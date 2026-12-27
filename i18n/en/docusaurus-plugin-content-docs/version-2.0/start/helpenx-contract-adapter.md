---
title: "HelpenX Shared Contracts adapter"
description: "NeoTask {{v2.version}} and HelpenX Shared Contracts {{contracts.version}} mapping boundaries, contract bundle distribution, 1.x/2.x compatibility, and installation constraints."
slug: /helpenx-contract-adapter
sidebar_label: "HelpenX contract adapter"
sidebar_position: 7
---

> Contract baseline: HelpenX Shared Contracts `{{contracts.version}}`
>
> Applies to: NeoTask 2.x (currently the {{v2.version}} pre-release). For 1.x adapter guidance see the [v1.0 docs](/en/docs/v1.0/helpenx-contract-adapter).
>
> Ownership: implemented once by the NeoTask foundation and shipped with NeoTask. PenShot, PenGen, and other embedded agents must not duplicate status, priority, error, human-interaction, or result mapping logic.

## Use cases

- An agent or upper-layer orchestrator (such as NeoFlow) needs to interact with NeoTask through HelpenX Shared Contracts.
- You need to map native NeoTask tasks, states, errors, human interactions, execution results, and events into contract structures.
- You need to understand how PyPI distributions bundle the contract package and where the 1.x and 2.x lines are compatible.

## 1. Boundaries and principles

- The NeoTask core package does not depend on a Shared Contracts Python package. The adapter emits plain dictionaries aligned with the `helpenx-shared-contracts {{contracts.version}}` JSON Schemas.
- The adapter owns the full `Shared Contracts ↔ NeoTask wire protocol` mapping:
  - Task / Task State / full Task reconstruction;
  - status, priority, time, and cost;
  - Error / HumanInteraction / HumanInteractionSubmission;
  - ExecutionResult / AgentResult;
  - Event;
  - synthesized metadata for embedded mode.
- Business `task_input` must not use reserved NeoTask/HelpenX keys: `__helpenx__`, `__checkpoint__`, `__signal__`, or `__parent_result__`.

## 2. Public entry points

```python
from neotask import HELPENX_CONTRACT_VERSION, HelpenXContractAdapter
from neotask.contracts import (
    build_contract_task,
    build_human_interaction,
    build_human_interaction_submission,
    build_task_state,
    expire_human_interaction,
    map_event,
    map_priority_to_contract,
    map_priority_to_neotask,
    map_status_from_contract,
    map_status_to_contract,
    map_task_error,
    normalize_contract_priority,
)
```

Main `HelpenXContractAdapter` methods:

| Method | Description |
| --- | --- |
| `submit_embedded` / `submit_embedded_async` | Submit domain input and capability requirements in embedded mode; the foundation synthesizes platform metadata |
| `submit_task` / `submit_task_async` | Submit a full contract Task in NeoFlow dispatch mode, preserving authoritative `task_id` / `dispatch_id` |
| `get_contract_task` / `get_contract_task_async` | Reconstruct a full Task from the native task and `data.__helpenx__`; returns `None` when metadata is missing |
| `get_task_state` / `get_task_state_async` | Emit a canonical Task State with complete fields |
| `get_execution_result` / `get_execution_result_async` | ExecutionResult for a terminal task |
| `get_agent_result` / `get_agent_result_async` | AgentResult for a successful task |
| `get_error` / `get_error_async` | Canonical Error for a failed or cancelled task |
| `get_human_interaction` | Build HumanInteraction from task metadata |

Pure-function entry points are available when you already hold a native NeoTask task dictionary (`build_task_state`, `build_contract_task`, `map_task_error`, `map_event`, and so on).

## 3. Task origins and metadata synthesis

### 3.1 NeoFlow dispatch mode (`task_origin="NEOFLOW"`)

- `task_id`, `dispatch_id`, `workflow_id`, `workflow_run_id`, `node_id`, and `idempotency_key` are provided by NeoFlow or another control plane and preserved as-is.
- A `TaskAlreadyExistsError` caused by a repeated `task_id` is treated as idempotent success.

### 3.2 Standalone/embedded mode (`task_origin="EMBEDDED"`)

Callers provide only domain input (`task_input`) and capability requirements (`required_capabilities`). NeoTask synthesizes the remaining platform metadata at submission time and stores it in `data.__helpenx__`:

| Metadata | Synthesis rule |
| --- | --- |
| `task_id` | Generate `task-<uuid4 hex>` when omitted and use it as the native task ID |
| `dispatch_id` | Generate `dispatch-<uuid4 hex>` for each dispatch |
| `workflow_id` | `embedded.workflow` (only satisfies the contract shape; does not reference a real NeoFlow definition) |
| `workflow_run_id` | `embedded.run-<task_id>` |
| `node_id` | Use the adapter `node_id` when omitted (default `embedded-node`) |
| `idempotency_key` | Generate `embedded-<task_id>` when omitted |
| `execution_id` | `execution-<task_id>` |
| `contract_version` | Contract version locked by the adapter (default `{{contracts.version}}`) |
| `task_origin` | `EMBEDDED` |
| `priority` / `timeout_ms` | Preserve the original canonical values for lossless Task State reads |
| `required_capabilities` | Array of canonical `capability-requirement` objects |
| `agent` | Optional `agent_id` / `agent_version` / `edition` for AgentResult backfill |
| `trace_context` | Optional pass-through |

`data.__helpenx__` is isolated from business input; `get_contract_task` emits a full Task structure and `get_task_state` emits a full Task State structure.

- `batch_id` is written directly to the native NeoTask batch field (not via `group=batch_id`); query batches with `TaskQuery(batch_id=...)`.
- The optional `metadata` argument to `submit_embedded` is passed through as native task `metadata` for adapter-private fields such as batch sequence numbers or callback URLs, without polluting domain `task_input`.
- `submit_embedded` passes `idempotency_key` or non-zero `delay` through only when explicitly provided, remaining compatible with external enqueue entry points such as `create_pending_task`.

## 4. Mapping rules

### 4.1 Status

| Native NeoTask | Shared Contract TaskState |
| --- | --- |
| `pending` | `PENDING` |
| `scheduled` | `SCHEDULED` |
| `running` | `RUNNING` |
| `waiting` | `WAITING` |
| `paused` | `PAUSED` (NeoTask 2.0 capability; 1.x explicitly rejects reverse mapping and task-status restoration) |
| `success` | `SUCCEEDED` |
| `failed` | `FAILED` |
| `cancelled` | `CANCELLED` |

### 4.2 Priority

| Shared Contract 0–100 | Named level | NeoTask 0–3 |
| --- | --- | --- |
| `0–24` | `CRITICAL` (10) | `0` |
| `25–49` | `HIGH` (35) | `1` |
| `50–74` | `NORMAL` (50) | `2` |
| `75–100` | `LOW` (85) | `3` |

`normalize_contract_priority` accepts integers in 0–100, numeric strings, or named levels; out-of-range or unknown values raise `ValueError`. Reverse mapping emits the named-level representative value (10/35/50/85) when original priority metadata is absent; embedded tasks read `data.__helpenx__.priority` first for lossless round-trips.

### 4.3 Time and TTL

- All timestamps use UTC ISO 8601 ending with `Z`.
- `timeout_ms` is converted to NeoTask `ttl` seconds, rounded up with a minimum of 1 second.
- Missing optional time fields are omitted rather than emitted as `null`.

### 4.4 Errors

`map_task_error` emits a shared-contract Error with `error_code`, `error_category`, `message`, `occurred_at`, `classification` (`severity` / `retryable`), `context`, and `details`.

- NeoTask stable error codes (`TASK_TIMEOUT`, `WAITING_TIMEOUT`, `HANDLER_ERROR`, `BUSINESS_FAILURE`, `PARENT_FAILED`, and others) determine the error category.
- `WAITING_TIMEOUT` → `TIMEOUT` (`retryable=false`); cancelled tasks → `TASK_CANCELLED` / `CANCELLATION`.
- Sensitive information such as stack traces is excluded.
- Failed or cancelled `ExecutionResult.result_status` is `FAILED`; its `error` field uses the `error_code` / `error_message` / `retryable` structure.

### 4.5 Human interaction

- `build_human_interaction` builds a `PENDING` `HumanInteraction`; `get_human_interaction` fills `execution_id` / `assignment_id` from task metadata.
- `build_human_interaction_submission` builds a `HumanInteractionSubmission`.
- Waiting timeouts mark the state `EXPIRED` via `expire_human_interaction`, matching the contract semantics that a waiting timeout is not a business failure. `get_human_interaction` automatically returns `EXPIRED` for failed tasks with `failure_reason="waiting_timeout"` or `error_info.code="WAITING_TIMEOUT"`.

### 4.6 Results

- `ExecutionResult`: emits `result_data` (decoded from the original `result` JSON) for successful tasks; returns `None` for non-terminal tasks.
- `AgentResult`: emitted only for successful terminal tasks. `agent` comes from call arguments first, then `data.__helpenx__.agent`; `result_type` defaults to the task `task_type`; `result_data` is the task result object.
- Result decoding failures raise `ValueError` rather than pretending success.

### 4.7 Events

`map_event` accepts a `TaskEvent`, an `EventRecord`, or a dictionary:

- `producer` is fixed to `neotask` / `NEOTASK`;
- `subject` is `TASK`, containing `subject_id` / `task_id` and optional `node_id`;
- `occurred_at` uses UTC ISO;
- `event_type` and persisted `event_id` / `sequence` are preserved; `event_id` is synthesized when missing.

## 5. NeoTask capability matrix

| Shared Contract capability | NeoTask 1.x (current {{v1.version}}) | NeoTask 2.0 |
| --- | --- | --- |
| Task states `PENDING`–`CANCELLED` | Supported (`paused` readable mapping only) | Supported, including `PAUSED` |
| `task_origin` / synthesized metadata | Adapter support | Native support |
| Priority 0–100 | Range mapping in adapter | Native or adapter |
| `task_group` decoupled from `batch_id` | Supported (native independent fields) | Supported |
| Human-in-the-loop waiting signals | Supported | Supported |
| Checkpoint / Recovery | Supported | Supported |
| Assignment / Lease / Fencing | Not provided | Native support |
| Durable events | Supported (v1.6+) | Supported |
| Idempotent submission | Supported (v1.7+) | Supported |
| `PAUSED` wire-protocol state | Not emitted | Supported |

1.x gap: reverse mapping of `PAUSED` is explicitly rejected. Assignment/Lease/Fencing are handled by callers through contract fallback semantics; the adapter does not fabricate those fields.

## 6. Usage example

```python
from neotask import HelpenXContractAdapter, TaskPool, TaskPoolConfig

async def handler(data):
    script = data["script"]
    return {"film_plan": {"schema": "penshot.film_plan", "script": script}}

with TaskPool(handler, TaskPoolConfig.memory()) as pool:
    adapter = HelpenXContractAdapter(pool)
    task_id = adapter.submit_embedded(
        "script.analysis",
        {"script": "第一场 夜晚 街道"},
        required_capabilities=["script.analysis"],
        priority=50,
        timeout_ms=120_000,
        agent_id="penshot",
        agent_version="1.0.0",
        edition="community",
    )
    result = pool.wait_for_result(task_id, timeout=120)
    state = adapter.get_task_state(task_id)
    execution = adapter.get_execution_result(task_id)
    agent_result = adapter.get_agent_result(task_id)
```

## 7. Validation record

Adapter outputs have been validated against the `helpenx-shared-contracts {{contracts.version}}` Schemas: `task`, `task-state`, `execution-result` (success/failure), `agent-result`, `error`, `human-interaction`, `human-interaction-submission`, and `event`.

## 8. Contract bundle distribution and loading {#contract-bundle}

Shared Contracts files are not committed to the NeoTask repository. They are distributed by the versioned site `https://contracts.helpenx.com`:

- Before `python -m build`, the PyPI workflow runs `python scripts/sync_contracts_bundle.py --version {{contracts.version}}`, downloads and verifies the archive, and embeds it in the wheel/sdist.
- Run the same command manually before local packaging. For offline builds use `--archive path/to/archive.zip`; when the same version is already present use `--if-missing` to skip the network request.
- Installed wheels/sdists include the contract bundle and work offline. Source checkouts or binaries without a generated bundle fetch the pinned version into the user cache on first load and reuse it.
- Load priority: explicit `NEOTASK_CONTRACTS_DIR` > packaged build artifact > versioned site cache/fetch.

```python
from neotask import load_contract_bundle

bundle = load_contract_bundle()
profile = bundle.get_profile("neotask")
schema = bundle.get_schema("task/task.schema.json")
print(bundle.version, bundle.source, profile["contract_version"], schema["$id"])
```

| Variable | Default | Description |
| --- | --- | --- |
| `NEOTASK_CONTRACTS_DIR` | Empty | Optional external bundle root (containing `schemas/` and `profiles/`) or `schemas` directory; loaded first when set |
| `NEOTASK_CONTRACTS_BASE_URL` | `https://contracts.helpenx.com` | Versioned contracts site base URL for runtime fetches |
| `NEOTASK_CONTRACTS_VERSION` | `{{contracts.version}}` | Pinned contract version; does not follow `latest` |
| `NEOTASK_CONTRACTS_CACHE_DIR` | System user cache directory | Runtime cache root; final directory is `<cache>/v<version>` |

Archive downloads verify `archive_sha256` in `versions.json`, per-file `SHA256SUMS`, and the version plus `community` view in `publication-community.json`. Path traversal, duplicate entries, and oversized archives are rejected.

## 9. 1.x / 2.x cross-version compatibility {#version-compatibility}

- Both version lines share the pinned baseline `HelpenX Shared Contracts {{contracts.version}}` and embed the same contract package in their distributions.
- Compatibility direction: tasks, results, and durable events produced by 1.x can be read by 2.x; non-`PAUSED`, non-`neotask.flow` data produced by 2.x can be read by 1.x. Frozen cross-version samples and regression tests are maintained in the repository.
- Capability boundary: `PAUSED` task status and the `neotask.flow` execution surface are 2.x-only additions. The 1.x adapter and task-status restoration entry point explicitly reject `PAUSED` with `ValueError` instead of silently degrading to `PENDING`.
- Before mixed deployment or rolling back from 2.x to 1.x, drain or migrate tasks in `PAUSED` state and flow executions; 1.x will not take them over.
- Installation constraints: pin the maintained 1.x line to `neotask>={{v1.minor}},<2` and 2.x to `neotask>=2,<3`; the current RC must be installed explicitly with `pip install "neotask=={{v2.version}}"` or `pip install --pre "neotask>=2,<3"`. The two lines release independently, with version numbers decided by their own release processes.
