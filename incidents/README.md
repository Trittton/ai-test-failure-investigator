# Public GitHub Actions incidents

[Browse the archive](https://trittton.github.io/ai-test-failure-investigator/vision.html#incidents) · [Inspect all job IDs and commits](records.json)

Each entry links a failed job to a later successful job in the same workflow and an upstream change. The initial four summaries cover a [runner image](https://github.com/Trittton/ai-test-failure-investigator/commit/20fb8c9331d2fa31b879b0b9531659ac4b48db74), [an ESLint import rule](https://github.com/eslint/eslint/commit/cc0cee623723f808341830751fa97760cd367c31), [a Flask type annotation](https://github.com/pallets/flask/commit/d086db856be187255b8ec61ef409357393020f32) and [a Playwright assertion about a Bun error](https://github.com/microsoft/playwright/commit/c975143034281879780bca657414b1babcdb8468).

The next three document [flaky redirect tests in Got](https://github.com/sindresorhus/got/commit/264ef3c6c7753e03ce0e60c34f1ffe82b610e2af), [a JSX lint failure](https://github.com/typescript-eslint/typescript-eslint/commit/082052355f575eeb117757153e68776d40162b6a) and [an optional realpath function](https://github.com/typescript-eslint/typescript-eslint/commit/bb19facaf4bac858fd8f3533dfeb3755c2bb26f4) in typescript-eslint.

The archive is historical. The six v1.5 additions are from Execa, Django, Svelte, Playwright Python, jQuery and Playwright Java. Seven v1.7 additions cover mypy, HTTPX, two separate Svelte changes, Poetry, PyPA Build and wheel. The [CI-only comparison](../ci/README.md) scores these 20 historical failures separately from the synthetic experiments. A job name may change after a matrix correction. In that case the passing record includes its own exact job name.

We required an accessible failed step, a relevant change and a later green run of the corresponding check. For example, we excluded a jsdom run where a change to an interceptor test coincided with a failure in a different web platform test. The controlled Juice Shop delivery failure is excluded too. This is a manually curated sample. A passing job supports the interpretation of a fix, but other inputs can also change between runs.

~~~sh
node incidents/check.mjs
node incidents/check.mjs --online
~~~

The offline check validates the record structure and flags some common forms of personal data and secrets. Online verification reads public job metadata from GitHub without credentials. It checks the workflow, job, commit, start time, conclusion and named step on each side. It makes two requests per pair. Rate limits or expired history can prevent rechecking older entries.

For each new incident inspect the failed step log and the source diff, identify the corresponding passing step, and write a short account of the evidence and fix. Review it for sensitive data. Keep raw logs, environment variables, user names and private paths out of the archive. Online verification cannot judge the explanation or replace manual review.
