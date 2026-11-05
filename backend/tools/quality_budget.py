"""The user-authorized CNY5 DeepSeek phase limit, inside the existing CNY20 ledger."""

from tools.evaluate_rag36 import BudgetExceeded, Ledger, ledger_guard, save

SCOPE = "quality36b-deepseek-"
CAP_CNY = 5.0


class QualityLedger(Ledger):
    def __init__(self, path, dataset_hash, namespace):
        if not namespace.startswith(SCOPE):
            raise ValueError("DeepSeek quality calls must share the phase budget scope")
        super().__init__(path, dataset_hash, namespace)
        with ledger_guard(path):
            self.reload()
            limits = self.data.setdefault("scoped_limits", {})
            if SCOPE in limits and limits[SCOPE]["budget_cny"] != CAP_CNY:
                raise ValueError("Budget scope changed; preserve the ledger and confirm authorization")
            limits.setdefault(SCOPE, dict(budget_cny=CAP_CNY,
                                         authorization="User explicitly limited this DeepSeek acceptance to CNY5, 2026-11-04"))
            save(path, self.data)

    def phase_used(self):
        return sum(c.get("charge_cny", c["reserved_cny"])
                   for c in self.data["calls"] if c["key"].startswith(SCOPE))

    def _reserve(self, kind, key, cost):
        # Called by Ledger.reserve while holding its OS lock, after reload.
        if self.phase_used() + cost > self.data["scoped_limits"][SCOPE]["budget_cny"]:
            raise BudgetExceeded("DeepSeek quality acceptance would exceed its CNY5 phase limit")
        return super()._reserve(kind, key, cost)
