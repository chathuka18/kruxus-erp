import { validateState } from "../shared/grid-query.js";
import { fail } from "./db.js";
import { text, version, positive } from "./values.js";
export function scope(b) {
  const screen = text(b.screen, "Screen", 80),
    gridKey = text(b.gridKey, "Grid", 160);
  if (!/^[a-zA-Z0-9_-]+$/.test(screen)) fail("Invalid screen");
  return { screen, gridKey };
}
export function parseState(value) {
  try {
    return validateState(value);
  } catch (e) {
    fail(e.message);
  }
}
export async function saveView(s, b, user, canShare) {
  const { screen, gridKey } = scope(b),
    old = b.id ? await s.get("gridViews", b.id) : null;
  if (old) {
    version(old, b);
    if (old.ownerId !== user.id && user.role !== "ADMIN")
      fail("Only the owner or administrator may edit a saved view", 403);
    if (old.screen !== screen || old.gridKey !== gridKey)
      fail("Saved view belongs to another grid");
  }
  const shared = !!b.shared;
  if (shared && !canShare)
    fail("Administrator permission is required to share filters", 403);
  const name = text(b.name, "Filter name", 80),
    other = (await s.all("gridViews", { screen, gridKey })).find(
      (v) =>
        v.id !== old?.id &&
        v.name.toLowerCase() === name.toLowerCase() &&
        v.ownerId === (old?.ownerId || user.id) &&
        !v.deleted,
    );
  if (other) fail("You already have a filter with this name", 409);
  const row = {
    screen,
    gridKey,
    name,
    shared,
    ownerId: old?.ownerId || user.id,
    state: parseState(b.state),
    deleted: false,
  };
  const r = old
    ? await s.set("gridViews", old.id, row)
    : await s.add("gridViews", row);
  await s.audit(old ? "GRID_VIEW_UPDATED" : "GRID_VIEW_CREATED", r.id);
  return r;
}
export async function viewAction(s, id, action, b, user, canReadShared) {
  const v = await s.get("gridViews", id);
  if (v.deleted) fail("Saved view no longer exists", 404);
  const own = v.ownerId === user.id;
  if (!own && !(v.shared && canReadShared))
    fail("Saved view is not available", 403);
  if (action === "delete") {
    if (!own && user.role !== "ADMIN")
      fail("Only the owner or administrator may delete a saved view", 403);
    await s.audit("GRID_VIEW_DELETED", id);
    return s.set("gridViews", id, { deleted: true });
  }
  if (action === "default") {
    const prefs = (
        await s.all("gridPreferences", {
          ownerId: user.id,
          screen: v.screen,
          gridKey: v.gridKey,
        })
      )[0],
      row = {
        ownerId: user.id,
        screen: v.screen,
        gridKey: v.gridKey,
        defaultViewId: b.clear ? null : id,
      };
    return prefs
      ? await s.set("gridPreferences", prefs.id, row)
      : await s.add("gridPreferences", row);
  }
  fail("Unknown saved-filter action");
}
