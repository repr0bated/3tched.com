import * as sdk from "chat";
import { runSurface } from "../surface/run.mjs";
import SURFACE from "./surface.json" with { type: "json" };

// The chat_sdk plugin's methods are this surface's commands, generated from the
// Chat SDK's own declarations. The binary runs in the caller's container.
await runSurface(sdk, SURFACE);
