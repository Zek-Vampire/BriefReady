"""Synthetic benchmark for the derived services. Not an API or browser benchmark.

Run: Siddharth/.venv/bin/python Anushree/benchmark_phase55.py
Reports the median of three repeats on this machine. The numbers describe these algorithms on
synthetic chains, not a guarantee for real projects.
"""

import platform
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from Siddharth.app.services import completeness, delivery, readiness  # noqa: E402


def project(size):
    rows = []
    for index in range(size):
        rows.append(
            {
                "id": f"r{index}",
                "title": f"Requirement {index}",
                "answer": "The system must record the change and notify the owner.",
                "parent": f"r{index - 1}" if index else None,
                "lifecycle": "Confirmed",
                "severity": "Medium",
                "phase": "Initial release",
                "evidence": "The system must record the change and notify the owner.",
                "refs": ["x"],
                "question": "What changes?",
            }
        )
    return {
        "token": "bench",
        "name": "Benchmark",
        "project_type": "E-commerce",
        "source": "A shop with orders, refunds, payments and inventory.",
        "rows": rows,
        "records": [],
        "queue": [],
    }


def estimates_for(rows):
    return {
        row["id"]: {
            "requirement": row["id"],
            "title": row["title"],
            "hours": 4,
            "labor_cost": 0,
            "currency": "INR",
            "assignee": "Dev" if i % 2 else "Dev2",
        }
        for i, row in enumerate(rows)
    }


def scenario_for(rows):
    model = delivery.Scenario.model_validate(
        {
            "title": "Benchmark",
            "estimates": [row["id"] for row in rows],
            "hours_per_day": 8,
            "start": "2027-01-01",
            "extra_cost": 0,
            "contingency_pct": 0,
            "assumption": "Synthetic two-person capacity",
        }
    )
    return delivery.scenario(model, estimates_for(rows), {row["id"]: row for row in rows})


def timed(function, repeats=3):
    samples = []
    for _ in range(repeats):
        started = time.perf_counter()
        function()
        samples.append((time.perf_counter() - started) * 1000)
    return round(statistics.median(samples), 2)


def main():
    print(f"python {sys.version.split()[0]} · {platform.platform()}")
    print(f"{'size':>6} {'completeness':>13} {'readiness':>11} {'scenario':>10}")
    for size in (25, 100, 250, 500, 1000):
        item = project(size)
        rows = item["rows"]
        # A scenario deliberately caps at 250 estimates; larger projects use several scenarios.
        scenario = f"{timed(lambda rows=rows: scenario_for(rows)):>7} ms" if size <= 250 else "   n/a"
        print(
            f"{size:>6} "
            f"{timed(lambda item=item: completeness.assess(item)):>11} ms "
            f"{timed(lambda item=item: readiness.assess(item, [], completeness.assess(item))):>8} ms "
            f"{scenario}"
        )


if __name__ == "__main__":
    main()
