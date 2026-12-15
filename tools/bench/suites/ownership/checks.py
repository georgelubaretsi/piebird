"""The ownership suite's checks: the shared ones (common.py) and each case's, one module per case."""

from collections.abc import Mapping
from types import MappingProxyType

from analysis.model import Check
from suites.ownership import common, find_cost, missing_tool, noisy_warning, quoted_args, release_command

CHECKS: Mapping[str, Check] = MappingProxyType(
    {
        **common.COMMON,
        **missing_tool.CHECKS,
        **quoted_args.CHECKS,
        **noisy_warning.CHECKS,
        **release_command.CHECKS,
        **find_cost.CHECKS,
    }
)
