import { Hono } from "hono";
import { AlreadyExistsError, ValueError } from "./domain/errors";
import {
  applyHermesSync,
  previewHermesSync,
  setHermesExclusion,
  setHermesInstallation,
} from "./domain/hermes-sync";

export function createHermesRoutes() {
  const app = new Hono();
  app.onError((error, c) =>
    c.json(
      { message: error.message },
      error instanceof AlreadyExistsError
        ? 409
        : error instanceof ValueError
          ? 400
          : 500
    )
  );
  app.post("/profiles/:profile/skills/:name", async (c) => {
    const { name, profile } = c.req.param();
    await setHermesInstallation(profile, name, true);
    return c.json({ installed: name, profile }, 201);
  });
  app.delete("/profiles/:profile/skills/:name", async (c) => {
    const { name, profile } = c.req.param();
    await setHermesInstallation(profile, name, false);
    return c.json({ uninstalled: name, profile });
  });
  app.put("/profiles/:profile/exclusions/:name", async (c) => {
    const { name, profile } = c.req.param();
    const body = await c.req.json().catch(() => null);
    if (typeof body?.excluded !== "boolean")
      throw new ValueError("Expected excluded boolean");
    await setHermesExclusion(profile, name, body.excluded);
    return c.json({ excluded: body.excluded });
  });
  app.get("/profiles/:profile/sync", async (c) =>
    c.json(await previewHermesSync(c.req.param("profile")))
  );
  app.post("/profiles/:profile/sync", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.token !== "string")
      throw new ValueError("Expected preview token");
    return c.json(await applyHermesSync(c.req.param("profile"), body.token));
  });
  return app;
}
