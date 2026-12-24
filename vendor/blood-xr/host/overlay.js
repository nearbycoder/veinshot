// What the host draws over an experience, such as its menu, has materials and a slice of depth of its
// own, so an experience that uses every material it may, or stands a wall in the way, loses nothing.
import { MAX_MATERIALS } from './abi.js';

/** Materials kept for it, after the experience's own. */
export const OVERLAY_MATERIALS = 24;
export const SLOTS = MAX_MATERIALS + OVERLAY_MATERIALS;
/** The nearest part of the depth range is its own. */
export const OVERLAY_DEPTH = 0.02;
