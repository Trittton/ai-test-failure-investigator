# Spoilers: hidden mechanisms and alternative explanations

Do not give this file to an investigator. Labels for all 28 faults are in `faults.mjs`.

## Underdetermined cases (expected: `unknown`)

| Fault | What is observed | Explanations the evidence allows | What was actually injected | What would settle it |
| --- | --- | --- | --- | --- |
| U1 | The booking action reads "Book a room", not "Reserve a room" | Product wording regressed; the test expectation is outdated | The app's label was changed | The agreed wording |
| U2 | `#export` is never found; no errors | The product renamed or removed the control; the test selector is stale | The app's element id was changed | The intended markup and change history |
| U3 | Activity list is empty on one attempt only; no error | Slow service; slow application code; the test waits too briefly | The response was delayed by 4.8 s on attempt 2 | Server timings and the latency requirement |
| U4 | Saving the Friday slot returns 409 "Slot already booked" | The test picked an occupied slot; the conflict check is wrong | The server treats that date as taken, with no visible booking | The stored reservations for that date |

## How the other causes are injected

- **Product:** the app's own code or server behaves differently (P5 returns an application
  error body on attempts 1 and 2).
- **Test:** the app is unchanged; a selector, value, path, expectation or step in the test differs.
- **Infrastructure:** the app and tests are unchanged; requests are aborted or answered with a
  gateway or availability error at the browser boundary.
