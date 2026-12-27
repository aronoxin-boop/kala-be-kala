# User blocking — v1 safety contract

Status: DRAFT / NOT DEPLOYED. Applies to the canonical UUID marketplace model only.

## User-facing behavior
- Blocking is unilateral, private and silent. The blocked account is not notified and the blocker list is visible only to its owner.
- A permanent authenticated account with a completed profile may block another existing profile. Self-blocking and anonymous sessions are rejected.
- The owner may unblock at any time. Unblocking affects future interactions only.
- Existing listings, offers, messages and conversation history are not deleted by blocking.
- The product must not expose a public blocked-by state or disclose who initiated a block.

## Server enforcement
- The private user_blocks table is RLS-enabled and has no direct client table grants.
- block_user, block_listing_owner, unblock_user, and list_my_blocked_users are narrow authenticated RPCs. The actor comes from auth.uid(), never a caller-supplied blocker ID. block_listing_owner resolves the active listing owner inside the database; public listing data does not expose owner UUIDs.
- Before a new offer, counteroffer version change, or message insert, database triggers check both directions of the pair.
- Blocking and protected writes take the same deterministic transaction advisory lock for the user pair. This serializes the check with concurrent block/write operations.
- A blocked pair cannot start a new offer, counter an existing offer, or send a new message in an existing conversation. Existing conversations remain readable under the current conversation-member policy; the UI should label them read-only once the block state is known.
- Offer accept/reject/withdraw/complete transitions are not blocked by this migration, so parties can resolve an already-open offer. A future product decision may add a safe cancellation flow, but must not silently erase the offer.

## Limits and rollout gates
- This migration is ordered after content reporting and depends on the canonical listing, offer and conversation schema.
- The disposable SQL integration test covers listing-owner resolution, idempotent blocking, self-block rejection, owner-only block listing, new offer denial, existing-conversation message denial, and history preservation.
- The pair-lock logic still needs an explicit concurrent block-versus-message/offer test before hosted beta.
- Listing cards now expose a block-owner action and a private blocked-users panel with unblock controls in the development UI. These controls depend on the draft RPC migration and a permanent authenticated account; neither is active in hosted beta. Offer-state UI and account-support workflows remain pending.
- No Auth, RLS, SQL, Storage, Edge Function or other hosted Supabase setting has been changed. The beta remains NO-GO.
