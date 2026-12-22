/**
 * Opens a mobile-mode select dialog (a bottom sheet) in its `mobileAppendTo` (e.g. `document.body`) and puts it back in
 * its place when it closes. iOS WebKit cuts a `position: fixed` element to the scrolling box it sits in, so a sheet
 * opened from a scrolling list lost its bottom rows behind whatever was below that box.
 */

/**
 * Keeps the place a sheet, or its overlay, left. Removed while they are out (the owner went away), it removes them too.
 */
class DwSelectPlaceMarker extends HTMLElement {
  disconnectedCallback() {
    // A move in the DOM connects the marker again before this runs.
    queueMicrotask(() => {
      const sheet = !this.isConnected && this.sheet;
      if (sheet) {
        stopWatchingPlace(sheet);
        returnMobileSheet(sheet);
      }
    });
  }
}
customElements.get('dw-select-place-marker') || customElements.define('dw-select-place-marker', DwSelectPlaceMarker);

// Moved out, a tap on the sheet or its overlay is no longer in its owner's path, so an owner that reacts to an
// outside tap on `window` would see one. The tap stops at `document`: its listeners (pull-to-refresh) still get it.
const TAP_START_EVENTS = ['pointerdown', 'touchstart'];

const composedParent = (node) => (node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentNode);

/**
 * @returns {Number} The highest z-index around the sheet's place: moved out, the sheet must still be above it.
 */
const placeZIndex = (node) => {
  let zIndex = 0;
  for (let ancestor = composedParent(node); ancestor instanceof Element; ancestor = composedParent(ancestor)) {
    zIndex = Math.max(zIndex, parseInt(getComputedStyle(ancestor).zIndex, 10) || 0);
  }
  return zIndex;
};

/**
 * @returns {Element} The element to watch for the sheet's place: the nearest ancestor that is hidden (`display: none`),
 * or else the nearest one with a size, which turns 0 when the place gets hidden.
 */
const placeBox = (node) => {
  for (let ancestor = composedParent(node); ancestor instanceof Element && ancestor !== document.body; ancestor = composedParent(ancestor)) {
    if (getComputedStyle(ancestor).display === 'none' || (ancestor.offsetWidth && ancestor.offsetHeight)) {
      return ancestor;
    }
  }
  return document.body;
};

const isPlaceHidden = (box) => !box.getClientRects().length;

const moveOut = (element, sheet) => {
  const marker = document.createElement('dw-select-place-marker');
  marker.hidden = true;
  marker.sheet = sheet;
  element.before(marker);
  sheet.mobileAppendTo.appendChild(element);
  return { element, marker };
};

/**
 * Moves the sheet out with the CSS custom properties its place gave it, which a rule in the owner's shadow root set
 * and its new place does not.
 */
const moveSheetOut = (sheet) => {
  const placeStyle = getComputedStyle(sheet);
  const placeProperties = [...placeStyle].filter((name) => name.startsWith('--'))
    .map((name) => [name, placeStyle.getPropertyValue(name)]);
  const move = moveOut(sheet, sheet);
  const bodyStyle = getComputedStyle(sheet);
  const lostProperties = placeProperties.filter(([name, value]) => bodyStyle.getPropertyValue(name) !== value);
  lostProperties.forEach(([name, value]) => sheet.style.setProperty(name, value));
  move.carriedProperties = lostProperties.map(([name]) => name);
  return move;
};

/**
 * Moves an open sheet and the overlay of its owner (`#overlay` in the same shadow root, as `dw-select` renders) to
 * its `mobileAppendTo`.
 */
const moveMobileSheet = (sheet) => {
  const sheetZIndex = parseInt(getComputedStyle(sheet).zIndex, 10) || 0;
  const zIndex = Math.max(sheetZIndex, placeZIndex(sheet) + 1);
  sheet._bodyMoves = [];
  const root = sheet.getRootNode();
  const overlay = root instanceof ShadowRoot && root.getElementById('overlay');
  if (overlay) {
    // Its styles stay behind in the owner's shadow root, so it takes them inline.
    const overlayStyle = overlay.getAttribute('style');
    const { backgroundColor } = getComputedStyle(overlay);
    overlay.setAttribute('style', `position: fixed; inset: 0; z-index: ${zIndex}; background-color: ${backgroundColor};`);
    sheet._bodyMoves.push({ ...moveOut(overlay, sheet), isOverlay: true, overlayStyle });
  }
  const sheetMove = moveSheetOut(sheet);
  if (zIndex !== sheetZIndex) {
    sheet.style.zIndex = zIndex;
    sheetMove.carriedProperties.push('z-index');
  }
  sheet._bodyMoves.push(sheetMove);
  sheet._stopTapAtDocument = (event) => {
    const path = event.composedPath();
    sheet._bodyMoves.some(({ element }) => path.includes(element)) && event.stopPropagation();
  };
  TAP_START_EVENTS.forEach((type) => document.addEventListener(type, sheet._stopTapAtDocument, { passive: true }));
  // Leaving its place disconnected the sheet, and that removed its outside-click and wheel listeners.
  sheet._addDialogKeyEventListeners();
};

/**
 * Puts the sheet and its overlay back in their place, or removes them when the place is gone.
 */
const returnMobileSheet = (sheet) => {
  const moves = sheet._bodyMoves;
  if (!moves) {
    return;
  }
  sheet._bodyMoves = null;
  TAP_START_EVENTS.forEach((type) => document.removeEventListener(type, sheet._stopTapAtDocument));
  moves.forEach(({ element, marker, isOverlay, overlayStyle, carriedProperties }) => {
    marker.sheet = null;
    marker.parentNode ? marker.replaceWith(element) : element.remove();
    isOverlay && (overlayStyle === null ? element.removeAttribute('style') : element.setAttribute('style', overlayStyle));
    carriedProperties && carriedProperties.forEach((name) => element.style.removeProperty(name));
  });
};

/**
 * Keeps the sheet in its place while the place is hidden (`display: none` on an ancestor), and out again when it shows.
 */
const watchPlace = (sheet) => {
  const box = placeBox(sheet);
  sheet._placeObserver = new ResizeObserver(() => {
    if (isPlaceHidden(box)) {
      returnMobileSheet(sheet);
    } else if (!sheet._bodyMoves && shouldMoveOut(sheet)) {
      moveMobileSheet(sheet);
    }
  });
  isPlaceHidden(box) || moveMobileSheet(sheet);
  sheet._placeObserver.observe(box);
};

const shouldMoveOut = (sheet) => !!(sheet.opened && sheet.mobileMode && sheet.mobileAppendTo);

export const stopWatchingPlace = (sheet) => {
  sheet._placeObserver && sheet._placeObserver.disconnect();
  sheet._placeObserver = null;
};

/**
 * Puts an open mobile-mode sheet and its overlay in its `mobileAppendTo`, and a closed one back in its place.
 * @param {Element} sheet - A `DwSelectBaseDialog`
 */
export const placeMobileSheet = (sheet) => {
  if (shouldMoveOut(sheet)) {
    sheet._placeObserver || watchPlace(sheet);
    return;
  }
  stopWatchingPlace(sheet);
  const isOut = !!sheet._bodyMoves;
  returnMobileSheet(sheet);
  // Out of mobile mode, or no `mobileAppendTo` any more, while open: the return disconnected it and removed its listeners.
  isOut && sheet.opened && sheet._addDialogKeyEventListeners();
};
