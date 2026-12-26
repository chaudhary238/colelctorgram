import { installNavListeners, navigationStarted } from "@/lib/navState";

installNavListeners();

export const onRouterTransitionStart = navigationStarted;
