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

export function countPublicActivity(events: ActivityEvent[], team: Set<string>): PublicActivity {
  // TODO(human): count the actions and USD volume that real (non-team) users created.
  void events;
  void team;
  return { actions: 0, usdVolumeE8: 0n };
}
