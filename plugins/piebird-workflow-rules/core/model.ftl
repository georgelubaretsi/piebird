## The rules, for an agent with no rules of its own: the always-applied ones in full, the rest by name.

rule = { $body }
rules-on-demand = Read one of these rules when its description fits your work:
rule-entry = - { $name }: { $description } ({ $file })

## In omp: a `wait` ended because it held back the results of the calls beside it.

wait-ended = `wait` was ended: the calls you made beside it had finished, and it was holding back their results, which are above. If they leave you nothing to do, call `wait` again, by itself.
