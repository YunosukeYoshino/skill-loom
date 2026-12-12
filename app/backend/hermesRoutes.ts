import { Hono } from "hono";
import { AlreadyExistsError, ValueError } from "./domain/errors";
import { installHermesSkill, uninstallHermesSkill } from "./domain/hermes";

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
    await installHermesSkill(name, profile);
    return c.json({ installed: name, profile }, 201);
  });
  app.delete("/profiles/:profile/skills/:name", (c) => {
    const { name, profile } = c.req.param();
    uninstallHermesSkill(name, profile);
    return c.json({ uninstalled: name, profile });
  });
  return app;
}
