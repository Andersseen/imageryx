import { Hono, type Context } from "hono";
import type { RequestIdVariables } from "../middleware/request-id";
import { parseDeliveryPath } from "./path";
import { resolveDelivery, type DeliveryDeps } from "./resolve-delivery";

export interface DeliveryRouteEnv {
  Variables: RequestIdVariables;
}

/**
 * Route design (see ARCHITECTURE.md): `/:projectSlug/assets/:rest{.+}`,
 * where `rest` is the asset's logical path, optionally followed by a
 * literal `/p/<presetSlug>` marker segment for a named-preset variant.
 */
export function createDeliveryRoute<E extends DeliveryRouteEnv>(
  resolveDeps: (c: Context<E>) => DeliveryDeps,
): Hono<E> {
  const route = new Hono<E>();

  route.get("/:projectSlug/assets/:rest{.+}", async (c) => {
    const notFound = (code: string) =>
      c.json(
        {
          error: { code, message: "Not Found", requestId: c.get("requestId") },
        },
        404,
      );

    const projectSlug = c.req.param("projectSlug");
    const { assetPath, presetSlug } = parseDeliveryPath(c.req.param("rest"));
    if (assetPath.length === 0) return notFound("asset_not_found");

    const outcome = await resolveDelivery(resolveDeps(c), {
      projectSlug,
      assetPath,
      presetSlug,
      ifNoneMatch: c.req.header("If-None-Match") ?? null,
    });

    if (outcome.kind === "error") return notFound(outcome.code);
    if (outcome.kind === "not-modified") {
      return c.body(null, 304, outcome.headers);
    }
    return c.body(outcome.body, 200, outcome.headers);
  });

  return route;
}
