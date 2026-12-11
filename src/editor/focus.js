const REVEAL_GAP = 8;
const PLACEMENT_EPSILON = 1;

function isEditorControl(node) {
  return node instanceof HTMLElement && !!node.dataset.editorField;
}

export function describeFocus(node = document.activeElement) {
  if (!(node instanceof HTMLElement) || node === document.body) return null;
  const {entryId, editorField, referenceField} = node.dataset;
  return {
    entryId: entryId ?? null,
    field: editorField ?? referenceField ?? null,
    source: referenceField ? 'reference' : editorField ? 'working' : 'chrome',
    caption: node.getAttribute('aria-label') || node.textContent.trim().slice(0, 100) || node.tagName
  };
}

export function fieldTarget(grid, entryId, fieldName = 'value') {
  const candidates = grid.querySelectorAll('[data-editor-field]');
  for (const control of candidates) {
    if (control.dataset.entryId === entryId && control.dataset.editorField === fieldName) {
      return control;
    }
  }
  return null;
}

export function focusEntry(grid, entryId, fieldName = 'value') {
  const target = fieldTarget(grid, entryId, fieldName);
  if (!target) return false;
  target.focus({preventScroll: true});
  revealControl(grid, target);
  return document.activeElement === target;
}

function scrollerOf(node) {
  return node.closest('[data-proof-scroll]');
}

function stickyEdge(scroller) {
  const sticky = scroller?.querySelector('[data-sticky]');
  if (!sticky) return null;
  const edge = sticky.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  return Math.min(edge.bottom, view.bottom);
}

// 手动滚动到冻结栏之下，避免 scrollIntoView 把控件对齐到滚动盒顶、被冻结栏盖住。
// 只做最小幅度的滚动：已经完整露出时不改变当前滚动位置。
export function revealControl(grid, target) {
  const scroller = scrollerOf(target) ?? scrollerOf(grid);
  if (!scroller || !target.getClientRects().length) return;
  const rect = target.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const topEdge = Math.max(view.top, stickyEdge(scroller) ?? view.top);

  let nextTop = scroller.scrollTop;
  if (rect.top < topEdge + REVEAL_GAP) {
    nextTop += rect.top - topEdge - REVEAL_GAP;
  } else if (rect.bottom > view.bottom - REVEAL_GAP) {
    nextTop += rect.bottom - view.bottom + REVEAL_GAP;
  }
  scroller.scrollTop = Math.max(0, nextTop);

  let nextLeft = scroller.scrollLeft;
  if (rect.left < view.left) {
    nextLeft += rect.left - view.left;
  } else if (rect.right > view.right) {
    nextLeft += rect.right - view.right;
  }
  scroller.scrollLeft = Math.max(0, nextLeft);
}

export function sequenceFocus(grid, entries, active, offset) {
  if (!entries.length) return null;
  const current = describeFocus(active);
  const before = entries.findIndex(entry => entry.id === current?.entryId);
  const after = Math.max(0, Math.min(entries.length - 1, before + offset));
  const next = entries[after];
  const control = current?.source === 'working' && current.field !== 'note'
    ? current.field
    : 'value';
  focusEntry(grid, next.id, control);
  return next;
}

function box(rect) {
  return {
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  };
}

function hasLayoutBox(rect) {
  return rect.width > PLACEMENT_EPSILON && rect.height > PLACEMENT_EPSILON;
}

// 以冻结栏下沿为可见上界，区分完整露出（full）、部分遮住（partial）与完全不可见（hidden）。
export function placementOf(scroller, target) {
  if (!scroller || !target) return 'hidden';
  const rect = target.getBoundingClientRect();
  if (!hasLayoutBox(rect)) return 'hidden';
  const view = scroller.getBoundingClientRect();
  const topEdge = Math.max(view.top, stickyEdge(scroller) ?? view.top);
  const hiddenVertically = rect.bottom <= topEdge + PLACEMENT_EPSILON ||
    rect.top >= view.bottom - PLACEMENT_EPSILON;
  const hiddenHorizontally = rect.right <= view.left + PLACEMENT_EPSILON ||
    rect.left >= view.right - PLACEMENT_EPSILON;
  if (hiddenVertically || hiddenHorizontally) return 'hidden';
  const fullyBelowSticky = rect.top >= topEdge - PLACEMENT_EPSILON;
  const fullyAboveBottom = rect.bottom <= view.bottom + PLACEMENT_EPSILON;
  const fullyInsideLeft = rect.left >= view.left - PLACEMENT_EPSILON;
  const fullyInsideRight = rect.right <= view.right + PLACEMENT_EPSILON;
  return fullyBelowSticky && fullyAboveBottom && fullyInsideLeft && fullyInsideRight
    ? 'full'
    : 'partial';
}

export function observePlacement(scroller, grid, entryId) {
  const focused = document.activeElement;
  const target = isEditorControl(focused) && focused.dataset.entryId === entryId
    ? focused
    : fieldTarget(grid, entryId);
  if (!target) return null;
  const rect = target.getBoundingClientRect();
  const state = placementOf(scroller, target);
  return {
    entryId,
    focus: describeFocus(target),
    box: box(rect),
    scrollTop: Math.round(scroller.scrollTop),
    state,
    // 保留布尔字段，旧交接包读取方仍可判断“是否至少有一部分可见”。
    visible: state !== 'hidden',
    capturedAt: new Date().toISOString()
  };
}

export function installEditorKeys(scroller, callbacks) {
  const onKey = event => {
    const source = event.target;
    if (!isEditorControl(source)) return;
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        callbacks.moveGroup(event.key === 'ArrowDown' ? 1 : -1);
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        callbacks.moveEntry(event.key === 'ArrowRight' ? 1 : -1);
      }
    }
    if (event.key === 'Enter' && event.ctrlKey && source.dataset.editorField === 'note') {
      event.preventDefault();
      callbacks.finishNote(source.dataset.entryId);
    }
  };
  scroller.addEventListener('keydown', onKey);
  return () => scroller.removeEventListener('keydown', onKey);
}
