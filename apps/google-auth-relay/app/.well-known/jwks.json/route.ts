import { loadRelayEnv } from "../../../lib/env";
import { getRelayPublicJwk } from "../../../lib/relay-jwt";

export const GET = async () => {
  const env = loadRelayEnv();
  const jwk = await getRelayPublicJwk(env.RELAY_SIGNING_PRIVATE_KEY);
  return Response.json(
    { keys: [jwk] },
    {
      headers: {
        "Cache-Control": "public, max-age=3600",
      },
    },
  );
};
