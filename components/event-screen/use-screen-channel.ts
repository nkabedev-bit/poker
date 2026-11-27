"use client";

import { useEffect } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * Calls `onChange` the moment the server says the screen behind `token` has changed —
 * the same realtime topic the hall's screen listens on. `enabled` is false in a local
 * demo run, which has no realtime to listen to.
 */
export function useScreenChannel(token: string, enabled: boolean, onChange: () => void) {
  useEffect(() => {
    if (!enabled) return;

    const supabase = createSupabaseBrowserClient();
    const channel = supabase
      .channel(`screen:${token}`)
      .on("broadcast", { event: "state-changed" }, () => onChange())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [enabled, onChange, token]);
}
