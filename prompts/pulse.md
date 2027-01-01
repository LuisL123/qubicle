# Pulse ({{NOW}}, Luis is {{MODE}})

Compare the current state (OpenRig queue, pending delivery and exception PRs in {{REPOS}}, `qb inbox`)
against the last digest ({{LAST}}).

If nothing meaningful changed, run `qb pulse-noop {{PULSE_ID}}` to record this
exact pulse as checked. Do not write a digest or notify Luis. Then reply NOOP.
Only record the receipt after completing the comparison.

Otherwise write {{OUT}}: at most 5 lines, one fact per line, links included,
blockers first. Then run: qb notify --level digest --file {{OUT}} "Update"
