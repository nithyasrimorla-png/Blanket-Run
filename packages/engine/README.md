# Shared allocation engine

This package contains runtime-independent TypeScript logic. It does not depend
on AWS, React, or network calls.

## Demand and urgency

`calculateDemandGap` returns
`max(0, ceil(headcount * targetPerPerson) - onHand - inTransit)`.
Headcount, inventory, and delivery age are non-negative safe integers;
`targetPerPerson` is a non-negative number.

`scoreUrgency` returns a 0–100 score, normalized component values, and the
effective weights. The default weights are 35% coverage deficit, 30% cold
exposure, 20% vulnerable population share, and 15% days since last delivery.
Cold exposure is an input score from 0 to 100. Days since delivery reaches
100 at `daysToMaxUrgency` (30 days by default). Weight overrides are
non-negative and normalized to 100%.

## Allocation

`allocateStock` performs urgency-weighted water-filling over integer stock
units. It caps each shelter at its unmet need and redistributes capped shares.
Urgency scores determine relative share weights, with a minimum weight of one
so zero-score shelters remain eligible. Integer remainders go by fractional
share, then shelter ID for deterministic ties. The result includes an
explanation for every shelter, including zero allocations, with score
components, quantity, and resulting target coverage percentage.

## Synthetic demo data

`DEMO_DATA_LABEL`, `DEMO_SHELTERS`, and `DEMO_AVAILABLE_STOCK` are fixed
synthetic fixtures; they are not real shelter or inventory data.

Run the unit tests with `npm test --workspace @blanket-run/engine` and type
check the package with `npm run typecheck --workspace @blanket-run/engine`.
