# Security policy

## Reporting a vulnerability

Use GitHub's private reporting: open the **Security** tab of this repository and choose **Report a
vulnerability**. Please do not open a public issue for a vulnerability.

You will get a reply within seven days: an acknowledgement and a first read, not necessarily a fix.
If a report turns out to be a bug rather than a vulnerability, it is moved to a public issue and
you are told so.

Useful in a report: the commit you were on, the hook input that reaches the problem, what it lets an
agent do that the guard claims to stop, and anything that reproduces it.

## What is covered

Only the current `main` branch. There are no tagged releases yet.

## What counts

These guards are pattern matchers over what an agent asks to do. Their limits are written at the top
of each guard file and in the README under "What this does not do". A limit that is written down is
not a vulnerability on its own. These are findings, and are wanted:

- an input that a guard says it refuses and that passes;
- a way for an agent to produce the unlock phrase, the spend phrase or an attributed quotation so
  that a guard counts it as typed by the person;
- a way for a helper agent started read-only to change a file or an outside system;
- anything that makes a guard fail open where its header says it fails closed.

## Supply chain

No runtime dependencies and no dev dependencies: Node built-ins only. CI's actions are pinned to
commit SHAs, not moving tags, and the workflow has read-only permissions and no secrets.
