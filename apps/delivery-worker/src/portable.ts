/**
 * The runtime-independent part of delivery, for `apps/self-hosted`: route
 * and resolution logic with database and storage injected. Never re-export
 * anything from `./index` or `./routes/*` that reads `c.env`.
 */
export {
  createDeliveryRoute,
  type DeliveryRouteEnv,
} from "./lib/delivery-route";
