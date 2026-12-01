import type { AuthChangeEvent, Session, SupabaseClient } from "@supabase/supabase-js";
/** Bootstrap reads must never overwrite a newer login, refresh or sign-out event. */
export function watchSession(auth: Pick<SupabaseClient["auth"], "getSession" | "onAuthStateChange">, receive: (session: Session | null, event: AuthChangeEvent) => void, failed: () => void) {
  let active = true;
  let revision = 0;
  const { data } = auth.onAuthStateChange((event, session) => {
    if (!active || (event === "INITIAL_SESSION" && revision > 0)) return;
    revision++;
    receive(session, event);
  });
  const request = revision;
  void auth.getSession().then(({ data, error }) => {
    if (!active || revision !== request) return;
    if (error) failed();
    else receive(data.session, "INITIAL_SESSION");
  }).catch(() => { if (active && revision === request) failed(); });
  return () => { active = false; data.subscription.unsubscribe(); };
}
