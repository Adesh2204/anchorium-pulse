/**
 * Public activity numbers with TEAM_WALLETS excluded (launch rule 6: our own wallets never inflate public stats).
 * Pure (no imports) so it is unit-testable. The contract's own stats() counts everyone, so the dashboard and landing
 * show these numbers instead, computed from the indexer's copy of the hub's events.
 *
 * Event args (lower-case addresses, bigints as decimal strings), oldest event first:
 * - ProfileActivated { user }                 ProfileDeactivated { user }
 * - PaymentSent { payer, recipient, token, amount, usdValueE8, ... }
 * - EscrowCreated { id, payer, payee, token, amount, ... }   (no USD value: volume is counted at release)
 * - EscrowReleased { id, payee, newTrustScore }             (the payer is the one who released; see EscrowCreated)
 * - EscrowCancelled { id } (called by the payee)            EscrowRefunded { id } (any holder; funds go to the payer)
 * - SplitCreated { id, creator, recipient, ... }            SplitSharePaid { id, payer, sharesPaid, usdValueE8 }
 * The contract's own rules: every one of these calls counts as one action; volume grows on PaymentSent,
 * SplitSharePaid and EscrowReleased (release volume = the escrow's USD value at release time, which no event carries).
 */
export type ActivityEvent = { name: string; args: Record<string, string | number | boolean> };
export type PublicActivity = { actions: number; usdVolumeE8: bigint };

/** Who performed each event (the wallet that sent the transaction), when the event tells us. */
function actorOf(e: ActivityEvent, escrowPayer: Map<string, string>): string | null {
  const a = e.args;
  const str = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : null);
  switch (e.name) {
    case "ProfileActivated":
    case "ProfileDeactivated":
      return str(a.user);
    case "PaymentSent":
    case "EscrowCreated":
    case "SplitSharePaid":
      return str(a.payer);
    case "SplitCreated":
      return str(a.creator);
    case "EscrowReleased":
      // Only the payer can release.
      return escrowPayer.get(String(a.id)) ?? null;
    case "EscrowCancelled":
      // Only the payee can cancel; EscrowCreated carried the payee.
      return escrowPayer.get(`payee:${String(a.id)}`) ?? null;
    case "EscrowRefunded":
      // Any holder may trigger it; the refund goes to the payer, so it counts as the payer's.
      return escrowPayer.get(String(a.id)) ?? null;
    default:
      return null;
  }
}

/**
 * Actions and USD volume created by real (non-team) users. An event counts as one action unless its actor is a team
 * wallet. Volume adds usdValueE8 from PaymentSent and SplitSharePaid. EscrowReleased carries no USD value, so release
 * volume is left out: the public number can only under-count, never inflate.
 */
export function countPublicActivity(events: ActivityEvent[], team: Set<string>): PublicActivity {
  const escrowPayer = new Map<string, string>();
  let actions = 0;
  let usdVolumeE8 = 0n;
  for (const e of events) {
    if (e.name === "EscrowCreated") {
      const id = String(e.args.id);
      if (typeof e.args.payer === "string") escrowPayer.set(id, e.args.payer.toLowerCase());
      if (typeof e.args.payee === "string") escrowPayer.set(`payee:${id}`, e.args.payee.toLowerCase());
    }
    const actor = actorOf(e, escrowPayer);
    if (actor === null || team.has(actor)) continue;
    actions += 1;
    if (e.name === "PaymentSent" || e.name === "SplitSharePaid") {
      const v = e.args.usdValueE8;
      if ((typeof v === "string" && /^\d+$/.test(v)) || typeof v === "number") usdVolumeE8 += BigInt(v);
    }
  }
  return { actions, usdVolumeE8 };
}
