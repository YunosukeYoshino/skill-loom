import { Hono } from "hono";
import { AlreadyExistsError, ValueError } from "./domain/errors";
import { installHermesSkill } from "./domain/hermes";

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
    await installHermesSkill(c.req.param("name"), c.req.param("profile"));
    return c.body(null, 204);
  });
  return app;
}
