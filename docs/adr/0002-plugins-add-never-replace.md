# Plugins add to the UI; they never replace built-in parts

Plugins contribute views in placements and additions in slots, next to the built-in UI. Unlike bb, they cannot replace the composer, thread list, or message rendering. Tonicode merges T3 Code nightlies every few days; making a core component replaceable means rewriting it into a pluggable form, and every upstream change to it would then conflict. Adding needs only a small hook at each placement.

## Considered Options

Wrapping (a plugin takes over a part but renders the built-in one as `Original`, as bb allows) stays available for a specific part if a real need appears.
