import { createD1DatabaseClient } from "@imageryx/database";
import { createDeliveryRoute } from "../lib/delivery-route";
import { getStorageProvider } from "../lib/env";
import type { RequestIdVariables } from "../middleware/request-id";

export const deliveryRoute = createDeliveryRoute<{
  Bindings: Env;
  Variables: RequestIdVariables;
}>((c) => ({
  db: createD1DatabaseClient(c.env.DB),
  storage: getStorageProvider(c.env),
}));
