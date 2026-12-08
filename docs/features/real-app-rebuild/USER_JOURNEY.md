# Real app rebuild: User Journey

QA walks this in a real browser at 375px, 768px and 1280px. Each step lists what the user does and what they must see.

## A. First visit (organiser)
1. Open the site signed out → landing: one sentence on what it does + **Sign in**.
2. Sign in with Clerk → no org yet → `/onboarding`: "Name your organisation" field + **Create organisation**. Empty name → "Name is required."
3. Create → `/rescue` empty state: "Add your first event." + **Add event**.

## B. Set up
4. Nonprofits tab → empty state + **Add nonprofit** → detail form (name, type segmented, distance, capacity stepper, accepts, address, phone) → **Save** → row appears: "Partner shelter A · Shelter · 2 mi · takes 150 · ••7374".
5. Volunteers tab → **Add volunteer** → name, phone, can be asked → **Save** → row with ••last4.
6. Account → Settings → coordinator phone → **Save** → shows ••last4.
7. Events tab → **Add event** → name, venue, date picker, safe window, ordered items → **Save** → row in list.

## C. Rescue
8. Rescue tab → "Pick today's event to start." → **Start rescue** on the event → countdown bar starts (e.g. 45:00), photo step shows.
9. **Take a photo of what's left** → camera → photo → "Looking at your photo…" → confirm card "About 100 tacos and 6 sandwiches."
10. **Fix** → steppers → change 100 to 90 → back; or say "make it 90 tacos" with the mic → You row "make it 90 tacos" → count updates.
11. **Yes, alert nonprofits** → outreach card: "Calling 2 nonprofits nearby. First yes gets it." with a dot row per nonprofit. Rescue tab gets an orange dot.
12. Phone rings (nonprofit) → press 1 → row turns "Partner shelter A said yes"; the other turns "taken"; volunteer stage row "Calling Jordan".
13. Volunteer phone rings → press 1 → "Jordan is on the way". The call says how to confirm: call this number back and press 1, or (when `SMS_ENABLED=true`) tap the link in the text.
14. Volunteer calls back and presses 1, or opens `/v/<token>` on their phone (signed out) → "Hi Jordan", pick up / drop off / by time → **Delivered** → "Thank you. It's recorded."
15. Organiser thread → "Delivered to Partner shelter A" → summary card: rescued 90, not rescued 6, by nonprofit → **Start a new rescue**.

## D. Failure paths
16. No nonprofit has a phone → confirm primary disabled, "No nonprofit has a phone yet." + **Add a phone** link works.
17. Nonprofit presses 2 on every call or 10 minutes pass → "Nobody took the 6 sandwiches." lot shows failed step.
18. Volunteer declines → next free volunteer called; none free → "Waiting for a free volunteer".
19. Unreadable photo → "Couldn't read that photo." + Count by hand works.
20. Daily photo cap reached → "Today's limit for photo estimates is reached. Count by hand."
21. Old or wrong volunteer link → "This link has expired. Call the organiser."
22. Sign out → any app URL → Clerk sign-in.

## E. Demo tools
23. Account → Demo tools → **Start sample rescue** → countdown bar shows "Sample data"; **Simulate a nonprofit yes** and **Simulate a volunteer reply** move the lot without calls; **Reset sample data** clears it.
