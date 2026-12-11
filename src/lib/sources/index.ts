import type { ProviderId } from "../api";
import { nexus } from "./nexus";
import type { ModProvider } from "./types";

/** Every mod source the browser can use. Nexus is where Wilds mods live. */
export const providers: Record<ProviderId, ModProvider> = { nexus };
export const providerList: ModProvider[] = [nexus];
export * from "./types";
