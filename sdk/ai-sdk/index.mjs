import * as sdk from "ai";
import { modelProvider, needModel, setModelReplies } from "../surface/model.mjs";
import { runSurface } from "../surface/run.mjs";
import SURFACE from "./surface.json" with { type: "json" };

// The ai_sdk plugin's methods are this surface's commands, generated from the
// AI SDK's own declarations. The binary runs in the caller's container. A model
// given as a string is the identity's own route: the bridge answers each model
// request and runs the command again with the replies so far.
const REPLIES = "__opdbus_model_replies";
globalThis.AI_SDK_DEFAULT_PROVIDER = modelProvider;

await runSurface(sdk, SURFACE, {
  before(request) {
    const { [REPLIES]: replies, ...rest } = request;
    setModelReplies(replies);
    return rest;
  },
  interrupt(error) {
    const request = needModel(error);
    return request === undefined ? undefined : { __opdbus_need_model: request };
  },
});
