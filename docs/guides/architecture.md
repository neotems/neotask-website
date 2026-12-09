---
title: Architecture
---

# Architecture

Describe the main components and the responsibilities of each one.

```mermaid
flowchart LR
    A[Application] --> B[Public API]
    B --> C[Core]
    C --> D[Adapters]
    D --> E[External services]
```

Prefer a small number of clear diagrams over decorative illustrations. Explain ownership, data flow, and failure handling in text.
