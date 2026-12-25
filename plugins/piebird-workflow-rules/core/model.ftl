## The rules, for an agent with no rules of its own: the always-applied ones in full, the rest by name.

rule = { $body }
rules-on-demand = Read one of these rules when its description fits your work:
rule-entry = - { $name }: { $description } ({ $file })

## In omp: a `wait` ended because it held back the calls beside it: their results, or their start.

wait-ended = `wait` was ended: it was holding back the calls you made beside it. omp starts a call written after a `wait` only once that ends, and gives you the results of all together; they are above. If they leave you nothing to do, call `wait` again, by itself.
