"""The built-in skill catalog.

A skill is pure data — a name, a description and a JSON rubric — so the catalog
grows by adding an entry here (or POSTing to /skills), never by touching the
interview code.

Two readers see a rubric, and they deliberately see different parts of it:
  - the **interviewer** sees ONLY `topics`, so the scoring criteria can never
    leak into the conversation and be played back at it;
  - the **evaluator** sees the whole rubric and grades the transcript against
    the weighted `scoring_criteria`, calibrated by `level_expectations`.

`category` is presentation only — the UI groups the skill picker by it.

Writing a good rubric
---------------------
`topics` are what the interviewer probes, so each description should name
concrete, checkable things ("GIL, threading vs asyncio") rather than adjectives
("good concurrency knowledge"). `depth` tunes how hard the interviewer pushes.
`level_expectations` is what stops the evaluator grading everyone against
perfection — it tells it what "good enough" looks like at each band.
"""
from sqlalchemy.orm import Session as DbSession

from . import models

# Bumped whenever the catalog below changes in a way existing databases should
# pick up. seed_skills() refreshes a stored skill only when its rubric carries a
# different version, so a rubric hand-edited through PUT /skills/{id} keeps its
# changes until the next bump.
SEED_VERSION = 2


def _t(name: str, depth: str, description: str) -> dict:
    """One probeable topic. depth: basic | intermediate | advanced."""
    return {"name": name, "depth": depth, "description": description}


def _levels(junior: str, mid: str, senior: str) -> dict:
    return {"junior": junior, "mid": mid, "senior": senior}


# ---- Scoring profiles ------------------------------------------------------
# Weights encode what actually separates a strong candidate in that kind of
# work. Engineering roles are graded hardest on correctness; architecture roles
# on reasoning about trade-offs; product/design/marketing roles on judgement and
# evidence of having shipped, because there is far less objectively "correct"
# knowledge to test.

TECHNICAL_CRITERIA = [
    {
        "criterion": "Technical accuracy",
        "weight": 0.35,
        "description": "Answers are factually correct. A confident misconception is penalised "
        "harder than an admitted gap",
    },
    {
        "criterion": "Depth of understanding",
        "weight": 0.25,
        "description": "Can explain WHY, the trade-offs, and what happens underneath — not just "
        "recite syntax or the happy path",
    },
    {
        "criterion": "Practical experience",
        "weight": 0.25,
        "description": "Evidence of real hands-on work: concrete examples, debugging stories, "
        "awareness of production concerns",
    },
    {
        "criterion": "Communication",
        "weight": 0.15,
        "description": "Clear, structured explanations appropriate for a technical peer",
    },
]

ARCHITECTURE_CRITERIA = [
    {
        "criterion": "Technical accuracy",
        "weight": 0.25,
        "description": "Components, protocols and failure modes are described correctly",
    },
    {
        "criterion": "Depth of reasoning",
        "weight": 0.35,
        "description": "Weighs alternatives explicitly, states assumptions, and can defend a "
        "choice against its strongest objection. Naming technologies without justifying "
        "them earns little",
    },
    {
        "criterion": "Practical experience",
        "weight": 0.25,
        "description": "Has operated systems like this: capacity numbers, incidents, migrations, "
        "things that went wrong",
    },
    {
        "criterion": "Communication",
        "weight": 0.15,
        "description": "Structures a large ambiguous problem clearly and drives the discussion",
    },
]

APPLIED_CRITERIA = [
    {
        "criterion": "Domain accuracy",
        "weight": 0.20,
        "description": "Uses the field's concepts, methods and vocabulary correctly",
    },
    {
        "criterion": "Judgement and reasoning",
        "weight": 0.25,
        "description": "Reasons from goals and constraints to a defensible decision, and can say "
        "what would change their mind",
    },
    {
        "criterion": "Practical experience",
        "weight": 0.35,
        "description": "Has actually done this work: specific projects, real numbers, outcomes "
        "including the ones that failed. Generic best-practice recital earns little",
    },
    {
        "criterion": "Communication and collaboration",
        "weight": 0.20,
        "description": "Explains clearly to a non-expert, and shows how they work with the "
        "people around the decision",
    },
]


def _skill(
    name: str,
    category: str,
    description: str,
    topics: list[dict],
    levels: dict,
    criteria: list[dict] = TECHNICAL_CRITERIA,
) -> dict:
    return {
        "name": name,
        "description": description,
        "rubric": {
            "seed_version": SEED_VERSION,
            "category": category,
            "topics": topics,
            "scoring_criteria": criteria,
            "level_expectations": levels,
        },
    }


_ENGINEERING = "Software Engineering"
_DATA = "Data & AI"
_CLOUD = "Cloud & Infrastructure"
_PRODUCT = "Product & Business"


CATALOG: list[dict] = [
    # ---- Software engineering ---------------------------------------------
    _skill(
        "Python Programming",
        _ENGINEERING,
        "General-purpose Python proficiency: language, ecosystem, and practice.",
        [
            _t("Core language fundamentals", "intermediate",
               "Data types, mutability, comprehensions, iterators and generators, exception "
               "handling, context managers, scoping and closures"),
            _t("Functions and OOP", "intermediate",
               "Decorators, classes vs dataclasses, dunder methods, inheritance vs composition, "
               "duck typing, properties"),
            _t("Standard library & ecosystem", "basic",
               "collections, itertools, pathlib, json, logging; virtual environments, pip/poetry, "
               "dependency pinning"),
            _t("Concurrency", "advanced",
               "The GIL, threading vs multiprocessing vs asyncio, event loops, when each is the "
               "right tool and when it makes things worse"),
            _t("Testing & code quality", "intermediate",
               "pytest, fixtures, parametrisation, mocking and its limits, type hints and mypy, "
               "linting and formatting"),
            _t("Performance & memory", "advanced",
               "Profiling with cProfile/py-spy, algorithmic vs interpreter overhead, generators "
               "for memory, __slots__, C extensions and NumPy as escape hatches"),
            _t("Real-world experience", "intermediate",
               "Debugging war stories, packaging and deployment, dependency conflicts, "
               "long-running services"),
        ],
        _levels(
            "Solid fundamentals; can explain core concepts and write clean code, limited depth "
            "on internals",
            "Comfortable with OOP patterns, testing and the ecosystem; some concurrency awareness; "
            "has shipped and maintained real code",
            "Explains internals (GIL, memory model, import system), reasons about trade-offs "
            "unprompted, and has production war stories",
        ),
    ),
    _skill(
        "JavaScript & TypeScript",
        _ENGINEERING,
        "Modern JS/TS language proficiency, async model, and the type system.",
        [
            _t("Language fundamentals", "intermediate",
               "Closures, `this` binding, prototypes, hoisting, equality and coercion, modules, "
               "destructuring and spread"),
            _t("Asynchronous JavaScript", "advanced",
               "Event loop, microtasks vs macrotasks, promises, async/await, error handling in "
               "async code, cancellation, common race conditions"),
            _t("TypeScript type system", "intermediate",
               "Structural typing, generics, unions and narrowing, utility types, `any` vs "
               "`unknown`, when types stop paying for themselves"),
            _t("Runtime & tooling", "basic",
               "Bundlers, transpilation targets, ESM vs CommonJS, npm/pnpm, semver and lockfiles"),
            _t("Testing", "intermediate",
               "Jest/Vitest, mocking modules, testing async code, unit vs integration boundaries"),
            _t("Real-world experience", "intermediate",
               "Debugging in the browser and in Node, memory leaks, migrating a JS codebase to TS"),
        ],
        _levels(
            "Writes correct modern JS; understands promises and basic types",
            "Confident with the async model and generics; sound tooling and testing habits",
            "Explains the event loop and type system precisely; has led a migration or set the "
            "conventions for a codebase",
        ),
    ),
    _skill(
        "Java",
        _ENGINEERING,
        "Core Java, the JVM, and building services with the Java ecosystem.",
        [
            _t("Language & OOP", "intermediate",
               "Interfaces vs abstract classes, generics and erasure, records, sealed types, "
               "equals/hashCode contracts, exceptions"),
            _t("Collections & streams", "intermediate",
               "Choosing the right collection, the Streams API, Optional, immutability"),
            _t("JVM internals", "advanced",
               "Memory model, heap vs stack, garbage collection and its tuning, class loading, "
               "reading a heap dump or GC log"),
            _t("Concurrency", "advanced",
               "Threads, executors, synchronized vs locks, volatile, the java.util.concurrent "
               "toolkit, virtual threads"),
            _t("Frameworks & build", "intermediate",
               "Spring / Spring Boot, dependency injection, JPA/Hibernate and its pitfalls, "
               "Maven or Gradle"),
            _t("Testing & quality", "intermediate",
               "JUnit 5, Mockito, integration testing, static analysis"),
        ],
        _levels(
            "Writes correct OO Java; knows the collections and basic Spring",
            "Comfortable with concurrency primitives, JPA pitfalls and the build; designs "
            "maintainable services",
            "Reasons about GC, the memory model and performance; has diagnosed production JVM "
            "issues",
        ),
    ),
    _skill(
        "React & Frontend Engineering",
        _ENGINEERING,
        "Building and maintaining production React interfaces.",
        [
            _t("React fundamentals", "intermediate",
               "Components, props vs state, reconciliation and keys, lists, controlled inputs, "
               "composition over inheritance"),
            _t("Hooks & effects", "advanced",
               "useState/useEffect/useMemo/useCallback/useRef, dependency arrays, cleanup, stale "
               "closures, when an effect is the wrong tool, custom hooks"),
            _t("State management & data fetching", "intermediate",
               "Local vs lifted vs global state, context and its re-render cost, server state and "
               "caching, loading and error states, optimistic updates"),
            _t("Performance", "advanced",
               "Diagnosing re-renders, memoisation and its cost, list virtualisation, code "
               "splitting, bundle size, Core Web Vitals"),
            _t("CSS, layout & accessibility", "intermediate",
               "Flexbox and grid, responsive design, semantic HTML, keyboard navigation, ARIA, "
               "focus management"),
            _t("Testing & tooling", "basic",
               "React Testing Library, testing user behaviour rather than implementation, "
               "component-level vs end-to-end"),
        ],
        _levels(
            "Builds working components and forms; understands props, state and basic hooks",
            "Handles effects and data fetching correctly; thinks about accessibility and "
            "re-render cost; tests components",
            "Explains reconciliation and render behaviour precisely; has fixed real performance "
            "problems and set architectural conventions",
        ),
    ),
    _skill(
        "Node.js Backend Development",
        _ENGINEERING,
        "Server-side JavaScript: services, I/O, and running them in production.",
        [
            _t("Runtime model", "advanced",
               "Event loop phases, non-blocking I/O, the thread pool, what blocks the loop and "
               "how you would notice, worker threads and clustering"),
            _t("Building services", "intermediate",
               "Express/Fastify/Nest, routing, middleware, validation, error handling, graceful "
               "shutdown, configuration"),
            _t("Data access", "intermediate",
               "Drivers vs ORMs, connection pooling, transactions, N+1 queries, migrations"),
            _t("Streams & files", "intermediate",
               "Readable/writable streams, backpressure, handling large uploads and exports"),
            _t("Security & reliability", "intermediate",
               "AuthN vs authZ, JWT and session trade-offs, input validation, rate limiting, "
               "secret handling, dependency risk"),
            _t("Operations", "intermediate",
               "Structured logging, health checks, metrics and tracing, diagnosing a memory leak "
               "or CPU spike in production"),
        ],
        _levels(
            "Builds a working REST service with a database and basic auth",
            "Understands the event loop, pooling and error handling; ships services that can be "
            "operated",
            "Reasons about backpressure, failure modes and observability; has debugged real "
            "production incidents",
        ),
    ),
    _skill(
        "REST & API Design",
        _ENGINEERING,
        "Designing HTTP APIs other teams can actually build against.",
        [
            _t("HTTP foundations", "intermediate",
               "Methods and their semantics, status codes, idempotency, caching headers, content "
               "negotiation, cookies vs headers"),
            _t("Resource modelling", "intermediate",
               "Nouns vs verbs, nesting depth, pagination, filtering and sorting, partial updates, "
               "bulk operations"),
            _t("Versioning & evolution", "advanced",
               "What counts as a breaking change, versioning strategies, deprecation, keeping "
               "clients working through a migration"),
            _t("Errors & contracts", "intermediate",
               "Consistent error shapes, validation feedback, OpenAPI, contract testing"),
            _t("Security", "intermediate",
               "OAuth2 and OIDC basics, API keys vs tokens, scopes, rate limiting, CORS, "
               "avoiding IDOR and mass-assignment"),
            _t("Alternatives & trade-offs", "advanced",
               "When GraphQL, gRPC, webhooks or an event stream beat REST — and what each costs"),
        ],
        _levels(
            "Designs a consistent CRUD API with correct verbs and status codes",
            "Handles pagination, errors, auth and versioning deliberately; documents the contract",
            "Reasons about evolution and client impact; has migrated a live API without breaking "
            "consumers",
        ),
        criteria=ARCHITECTURE_CRITERIA,
    ),
    _skill(
        "Data Structures & Algorithms",
        _ENGINEERING,
        "Problem-solving fundamentals and complexity reasoning.",
        [
            _t("Core data structures", "intermediate",
               "Arrays, hash maps, linked lists, stacks and queues, heaps, trees, graphs — and "
               "what each actually costs in memory and time"),
            _t("Complexity analysis", "intermediate",
               "Big-O for time and space, amortised cost, average vs worst case, why the constant "
               "factor sometimes wins"),
            _t("Algorithmic techniques", "advanced",
               "Sorting and searching, two pointers, sliding window, recursion, dynamic "
               "programming, greedy choices, graph traversal"),
            _t("Problem solving out loud", "intermediate",
               "Restating a problem, working an example, choosing a structure and justifying it, "
               "spotting edge cases before coding"),
            _t("Applied judgement", "intermediate",
               "Recognising these structures in real code, and knowing when the library "
               "implementation is the right answer"),
        ],
        _levels(
            "Knows the common structures and can analyse simple loops",
            "Picks appropriate structures, analyses complexity correctly, solves standard "
            "patterns with guidance",
            "Reasons about trade-offs fluently, handles novel problems, and connects the theory to "
            "real system decisions",
        ),
    ),
    _skill(
        "System Design",
        _ENGINEERING,
        "Designing systems at scale, and defending the trade-offs.",
        [
            _t("Requirements & estimation", "intermediate",
               "Turning a vague brief into functional and non-functional requirements; back-of-"
               "envelope traffic, storage and bandwidth numbers"),
            _t("Data storage", "advanced",
               "SQL vs NoSQL vs object storage, indexing, sharding and partitioning, replication, "
               "consistency models, CAP in practice"),
            _t("Scaling & performance", "advanced",
               "Horizontal vs vertical, load balancing, caching layers and invalidation, CDNs, "
               "queues and async processing, backpressure"),
            _t("Reliability", "advanced",
               "Failure modes, redundancy, timeouts and retries, idempotency, circuit breakers, "
               "graceful degradation, blast radius"),
            _t("Architecture patterns", "intermediate",
               "Monolith vs services, event-driven design, API gateways, the real costs of "
               "distributing a system"),
            _t("Operating it", "intermediate",
               "Monitoring, SLOs, deployment strategies, capacity planning, what you would watch "
               "on launch night"),
        ],
        _levels(
            "Sketches a sensible three-tier system and names the components",
            "Estimates load, chooses storage and caching deliberately, and discusses failure modes",
            "Drives the discussion, quantifies trade-offs, designs for failure and evolution, and "
            "draws on systems actually operated",
        ),
        criteria=ARCHITECTURE_CRITERIA,
    ),
    _skill(
        "Git & Collaborative Development",
        _ENGINEERING,
        "Version control and the day-to-day mechanics of working in a team.",
        [
            _t("Git model", "intermediate",
               "Commits as snapshots, branches and refs, the index, merge vs rebase, what a "
               "fast-forward actually is"),
            _t("Recovering from mistakes", "advanced",
               "reflog, reset modes, revert vs reset, cherry-pick, bisect, undoing a bad push"),
            _t("Branching & release flow", "intermediate",
               "Trunk-based vs GitFlow, feature flags, release branches, hotfixes, tagging"),
            _t("Code review", "intermediate",
               "Writing a reviewable change, useful review comments, disagreeing productively, "
               "review as knowledge sharing"),
            _t("Team practice", "basic",
               "Commit hygiene and messages, conflict resolution, CI gates, working with people "
               "across time zones"),
        ],
        _levels(
            "Comfortable with branch, commit, merge and pull requests",
            "Rebases and resolves conflicts confidently; reviews well; understands the branching "
            "strategy in use",
            "Recovers from any repository state, sets team conventions, and reasons about release "
            "flow and its trade-offs",
        ),
        criteria=APPLIED_CRITERIA,
    ),
    _skill(
        "QA & Test Automation",
        _ENGINEERING,
        "Testing strategy and automation that catches real defects.",
        [
            _t("Testing strategy", "intermediate",
               "Test pyramid vs trophy, unit/integration/end-to-end boundaries, what NOT to "
               "automate, risk-based prioritisation"),
            _t("Test design", "advanced",
               "Equivalence partitioning, boundary values, negative and edge cases, exploratory "
               "testing, finding the bug the spec did not mention"),
            _t("Automation craft", "intermediate",
               "Selenium/Playwright/Cypress, selector strategy, test data management, fixtures, "
               "parallelisation"),
            _t("Flakiness & reliability", "advanced",
               "Root-causing flaky tests, waits vs polling, isolation, keeping a suite trustworthy "
               "as it grows"),
            _t("CI & reporting", "intermediate",
               "Running suites in CI, gating merges, triaging failures, coverage and its "
               "limitations"),
            _t("API & performance testing", "intermediate",
               "Contract testing, mocking services, load testing basics and reading the results"),
        ],
        _levels(
            "Writes clear test cases and basic automated checks",
            "Owns a suite: designs coverage deliberately, keeps it stable, integrates it with CI",
            "Sets testing strategy, quantifies risk and cost, and has rescued an untrustworthy "
            "suite",
        ),
    ),
    # ---- Data & AI ---------------------------------------------------------
    _skill(
        "SQL & Relational Databases",
        _DATA,
        "Querying, modelling and tuning relational data.",
        [
            _t("Querying", "intermediate",
               "Joins of every kind, aggregation and GROUP BY semantics, subqueries vs CTEs, "
               "window functions, NULL behaviour"),
            _t("Data modelling", "intermediate",
               "Normalisation and when to denormalise deliberately, keys and constraints, "
               "relationships, choosing data types"),
            _t("Indexing & query performance", "advanced",
               "B-tree and composite indexes, selectivity, reading an EXPLAIN plan, why an index "
               "is ignored, the write cost of indexing"),
            _t("Transactions & concurrency", "advanced",
               "ACID, isolation levels and the anomalies each permits, locking, deadlocks, "
               "optimistic vs pessimistic concurrency"),
            _t("Operations", "intermediate",
               "Migrations without downtime, backups and restores, replication and read replicas, "
               "connection pooling"),
            _t("Real-world experience", "intermediate",
               "Diagnosing a slow query in production, a schema change gone wrong, data quality "
               "problems"),
        ],
        _levels(
            "Writes correct joins and aggregations; understands keys",
            "Designs sound schemas, uses window functions, reads a query plan and adds the right "
            "index",
            "Reasons about isolation levels, locking and scale; has tuned and migrated live "
            "databases",
        ),
    ),
    _skill(
        "Data Analysis",
        _DATA,
        "Turning raw data into decisions people can trust.",
        [
            _t("Framing the question", "intermediate",
               "Translating a vague business question into something measurable; choosing the "
               "metric; knowing what would count as an answer"),
            _t("Data wrangling", "intermediate",
               "Joins and aggregation in SQL or pandas, reshaping, missing data, deduplication, "
               "handling outliers honestly"),
            _t("Statistics", "advanced",
               "Distributions, sampling and bias, confidence intervals, significance and its "
               "misuse, correlation vs causation, A/B test design and reading results"),
            _t("Visualisation & communication", "intermediate",
               "Choosing the right chart, honest axes, dashboards vs one-off analysis, "
               "presenting an unwelcome finding to a stakeholder"),
            _t("Tooling", "basic",
               "SQL, pandas or R, spreadsheets, BI tools; reproducibility of an analysis"),
            _t("Real-world experience", "intermediate",
               "An analysis that changed a decision, one that turned out wrong, and how the data "
               "quality was validated"),
        ],
        _levels(
            "Cleans and summarises data correctly; builds clear charts",
            "Designs an analysis end to end, applies statistics soundly, communicates findings to "
            "stakeholders",
            "Frames ambiguous business questions, quantifies uncertainty, challenges the data, and "
            "has driven real decisions",
        ),
        criteria=APPLIED_CRITERIA,
    ),
    _skill(
        "Data Engineering",
        _DATA,
        "Building pipelines and platforms that deliver reliable data.",
        [
            _t("Pipeline design", "intermediate",
               "Batch vs streaming, ETL vs ELT, idempotency and reprocessing, backfills, "
               "incremental loads, late-arriving data"),
            _t("Orchestration", "intermediate",
               "Airflow/Dagster/Prefect, DAG design, dependencies, retries, alerting on failure"),
            _t("Storage & modelling", "advanced",
               "Data warehouse vs lake vs lakehouse, partitioning and file formats (Parquet), "
               "star schemas, slowly changing dimensions"),
            _t("Distributed processing", "advanced",
               "Spark or equivalent, shuffles and skew, partitioning strategy, cost and "
               "performance tuning"),
            _t("Streaming", "advanced",
               "Kafka, exactly-once vs at-least-once, event time vs processing time, watermarks, "
               "consumer lag"),
            _t("Data quality & governance", "intermediate",
               "Contracts and schema evolution, tests and validation, lineage, PII handling, "
               "cost control"),
        ],
        _levels(
            "Builds and schedules a working batch pipeline",
            "Designs idempotent pipelines, models a warehouse, handles failures and backfills",
            "Owns platform decisions: streaming semantics, cost, governance, and pipelines that "
            "survive bad upstream data",
        ),
    ),
    _skill(
        "Machine Learning",
        _DATA,
        "Building models that hold up outside the notebook.",
        [
            _t("Fundamentals", "intermediate",
               "Supervised vs unsupervised, bias-variance, overfitting, regularisation, "
               "train/validation/test discipline, cross-validation"),
            _t("Feature engineering & data", "intermediate",
               "Encoding, scaling, leakage (and how to spot it), imbalanced classes, missing "
               "values, the cost of more data vs a better model"),
            _t("Algorithms", "advanced",
               "Linear and logistic regression, trees and gradient boosting, clustering, neural "
               "networks — and when the simplest model is the right answer"),
            _t("Evaluation", "advanced",
               "Choosing a metric that matches the business cost, precision/recall trade-offs, "
               "ROC vs PR curves, calibration, offline vs online results diverging"),
            _t("Deployment & monitoring", "advanced",
               "Serving, latency budgets, drift detection, retraining cadence, shadow "
               "deployments and A/B tests, reproducibility"),
            _t("Responsible ML", "intermediate",
               "Fairness across groups, explainability, failure modes a stakeholder should be "
               "warned about"),
        ],
        _levels(
            "Trains and evaluates standard models correctly; understands overfitting",
            "Designs the full pipeline, picks metrics deliberately, avoids leakage, deploys a "
            "model",
            "Reasons about production behaviour — drift, calibration, cost of errors — and has "
            "shipped models that were monitored and retrained",
        ),
    ),
    _skill(
        "Generative AI & LLM Engineering",
        _DATA,
        "Building reliable products on top of large language models.",
        [
            _t("How LLMs work", "intermediate",
               "Tokenisation, context windows, sampling parameters, why models hallucinate, "
               "what fine-tuning does and does not fix"),
            _t("Prompting & structured output", "intermediate",
               "System vs user roles, few-shot examples, decomposition, forcing JSON or schemas, "
               "handling a malformed response"),
            _t("RAG", "advanced",
               "Chunking strategy, embeddings and vector stores, hybrid and re-ranked retrieval, "
               "grounding and citation, diagnosing whether retrieval or generation failed"),
            _t("Agents & tool use", "advanced",
               "Function/tool calling, multi-step loops, guardrails and termination, when an "
               "agent is the wrong architecture"),
            _t("Evaluation", "advanced",
               "Building an eval set, LLM-as-judge and its biases, regression testing prompts, "
               "measuring quality rather than eyeballing it"),
            _t("Production concerns", "intermediate",
               "Latency and streaming, token cost control, caching, rate limits and fallbacks, "
               "prompt injection and data leakage, PII"),
        ],
        _levels(
            "Uses an LLM API competently; writes effective prompts; understands basic RAG",
            "Builds a grounded RAG or tool-using application, handles failures, controls cost",
            "Evaluates systematically, reasons about retrieval quality and security, and has run "
            "an LLM feature in production under real load",
        ),
    ),
    # ---- Cloud & infrastructure -------------------------------------------
    _skill(
        "Linux & Networking",
        _CLOUD,
        "Operating Linux systems and understanding what moves between them.",
        [
            _t("Command line & filesystem", "intermediate",
               "Navigation, permissions and ownership, pipes and redirection, grep/sed/awk, "
               "find, archives, shell scripting"),
            _t("Processes & resources", "intermediate",
               "Process lifecycle, signals, systemd services, cron, ps/top/htop, file "
               "descriptors, ulimits"),
            _t("Troubleshooting", "advanced",
               "A box is slow or full or unreachable — the actual sequence of commands: load "
               "average, iostat, memory vs cache, disk usage, log hunting"),
            _t("Networking fundamentals", "advanced",
               "TCP/IP, DNS resolution order, HTTP and TLS handshakes, ports and firewalls, "
               "NAT, routing, tcpdump/netstat/ss/dig/curl"),
            _t("Security basics", "intermediate",
               "SSH and key management, least privilege, sudo, patching, hardening a server"),
        ],
        _levels(
            "Comfortable at the shell; can read logs and manage services",
            "Diagnoses resource and connectivity problems methodically; writes useful scripts",
            "Debugs the hard ones from first principles — packet captures, kernel-level "
            "resource exhaustion — and hardens systems",
        ),
    ),
    _skill(
        "Docker & Kubernetes",
        _CLOUD,
        "Containerising applications and running them on Kubernetes.",
        [
            _t("Container fundamentals", "intermediate",
               "Images vs containers, layers and caching, namespaces and cgroups, containers vs "
               "VMs, writing a small secure Dockerfile, multi-stage builds"),
            _t("Kubernetes objects", "intermediate",
               "Pods, Deployments, Services, Ingress, ConfigMaps and Secrets, namespaces, "
               "labels and selectors"),
            _t("Scheduling & resources", "advanced",
               "Requests vs limits, QoS classes, OOMKills, affinity and taints, autoscaling "
               "(HPA and cluster), why a pod is stuck Pending"),
            _t("Networking & storage", "advanced",
               "Cluster DNS, Service types, how traffic actually reaches a pod, persistent "
               "volumes, StatefulSets"),
            _t("Operations", "advanced",
               "Rolling updates and rollbacks, probes, debugging CrashLoopBackOff, logs and "
               "metrics, Helm or Kustomize, RBAC"),
        ],
        _levels(
            "Builds images and deploys a service with a Deployment and Service",
            "Configures resources, probes, config and ingress correctly; debugs common pod "
            "failures",
            "Reasons about scheduling, networking and stateful workloads; has operated and "
            "upgraded real clusters",
        ),
    ),
    _skill(
        "DevOps & CI/CD",
        _CLOUD,
        "Delivery pipelines, infrastructure as code, and production readiness.",
        [
            _t("CI/CD pipelines", "intermediate",
               "Build/test/deploy stages, caching, artefacts, gates and approvals, keeping "
               "pipelines fast and trustworthy"),
            _t("Deployment strategies", "advanced",
               "Blue-green, canary, rolling, feature flags, database migrations alongside code, "
               "rollback plans that actually work"),
            _t("Infrastructure as code", "intermediate",
               "Terraform or equivalent, state management, modules, drift, review and promotion "
               "across environments"),
            _t("Observability", "advanced",
               "Logs, metrics and traces and what each is for; SLOs and error budgets; alerting "
               "that does not cry wolf; on-call and incident response"),
            _t("Security in the pipeline", "intermediate",
               "Secret management, least-privilege runners, dependency and image scanning, "
               "supply-chain risk"),
            _t("Real-world experience", "intermediate",
               "An incident they were on call for, a rollback, a migration, or a pipeline they "
               "made dramatically faster"),
        ],
        _levels(
            "Maintains a working pipeline and deploys reliably",
            "Designs pipelines and environments, uses IaC properly, sets up meaningful monitoring",
            "Owns delivery and reliability: deployment strategy, error budgets, incident "
            "response, and measurable improvements",
        ),
    ),
    _skill(
        "AWS Cloud Architecture",
        _CLOUD,
        "Designing and running workloads on AWS.",
        [
            _t("Core services", "intermediate",
               "EC2, S3, RDS, Lambda, ECS/EKS, SQS/SNS, CloudFront — and choosing between them "
               "for a given workload"),
            _t("Networking", "advanced",
               "VPCs, subnets and route tables, security groups vs NACLs, load balancers, "
               "private connectivity, why an instance cannot reach the internet"),
            _t("Identity & security", "advanced",
               "IAM users vs roles, policy evaluation, least privilege, KMS and encryption, "
               "secrets, cross-account access"),
            _t("Reliability & scale", "advanced",
               "Multi-AZ vs multi-region, auto scaling, backups and restore testing, RTO/RPO, "
               "designing for an AZ failure"),
            _t("Cost", "intermediate",
               "What actually drives the bill, instance purchasing options, storage classes, "
               "data transfer charges, finding and cutting waste"),
            _t("Operations", "intermediate",
               "CloudWatch, infrastructure as code on AWS, tagging, account structure"),
        ],
        _levels(
            "Deploys applications using core services and understands IAM basics",
            "Designs a secure VPC and a scalable, monitored architecture; manages cost "
            "consciously",
            "Makes account-level and multi-region decisions, quantifies cost and reliability "
            "trade-offs, and has run production workloads at scale",
        ),
        criteria=ARCHITECTURE_CRITERIA,
    ),
    _skill(
        "Cybersecurity Fundamentals",
        _CLOUD,
        "Securing applications and responding when something goes wrong.",
        [
            _t("Core concepts", "intermediate",
               "CIA triad, threat modelling, defence in depth, least privilege, attack surface, "
               "risk vs cost of a control"),
            _t("Application security", "advanced",
               "OWASP Top 10 in practice — injection, XSS, CSRF, broken access control, SSRF — "
               "with real mitigations rather than names"),
            _t("Authentication & cryptography", "advanced",
               "Password storage and hashing, MFA, session and token handling, TLS, symmetric vs "
               "asymmetric, key management, what NOT to implement yourself"),
            _t("Network & infrastructure security", "intermediate",
               "Segmentation, firewalls, hardening, patch management, logging and detection"),
            _t("Incident response", "intermediate",
               "Detection, containment, eradication, recovery, post-mortems, evidence handling, "
               "disclosure and communication"),
            _t("Governance", "basic",
               "Compliance frameworks at a high level, security reviews, secure SDLC, working "
               "with engineering teams rather than against them"),
        ],
        _levels(
            "Knows the common vulnerability classes and standard mitigations",
            "Threat-models a system, reviews code and configuration, drives fixes with engineers",
            "Reasons about risk and trade-offs at the organisation level; has led incident "
            "response or built a security programme",
        ),
    ),
    # ---- Product & business -----------------------------------------------
    _skill(
        "Product Management",
        _PRODUCT,
        "Deciding what to build, why, and what success looks like.",
        [
            _t("Discovery & user research", "intermediate",
               "Interviews that avoid leading questions, separating the stated want from the "
               "underlying problem, validating before building"),
            _t("Prioritisation & strategy", "advanced",
               "Frameworks and their limits, opportunity cost, saying no, sequencing, "
               "communicating why something was cut"),
            _t("Metrics", "advanced",
               "Choosing a north star, leading vs lagging indicators, instrumentation, A/B tests "
               "and their pitfalls, recognising a vanity metric"),
            _t("Execution & delivery", "intermediate",
               "Writing a spec engineers can act on, scoping an MVP, trade-offs under a deadline, "
               "working with design and engineering"),
            _t("Stakeholder management", "intermediate",
               "Aligning conflicting stakeholders, handling an executive request that contradicts "
               "the data, managing expectations"),
            _t("Outcomes", "advanced",
               "A launch they owned end to end, what the numbers did, and what they would do "
               "differently — including something that failed"),
        ],
        _levels(
            "Writes clear requirements and works well with a team on a defined product area",
            "Owns a product area: runs discovery, prioritises with reasoning, ships and measures",
            "Sets strategy, makes defensible bets under uncertainty, and can point to measured "
            "business outcomes",
        ),
        criteria=APPLIED_CRITERIA,
    ),
    _skill(
        "UI/UX Design",
        _PRODUCT,
        "Designing interfaces that are usable, accessible and shippable.",
        [
            _t("User research", "intermediate",
               "Methods and when each applies, usability testing, personas and journey maps as "
               "tools rather than artefacts, synthesising findings"),
            _t("Interaction & information design", "advanced",
               "Information architecture, flows, states (empty, loading, error, success), "
               "affordances, reducing cognitive load, forgiving mistakes"),
            _t("Visual design", "intermediate",
               "Hierarchy, typography, colour and contrast, spacing and grids, consistency"),
            _t("Design systems", "intermediate",
               "Components and tokens, documentation, keeping a system alive as the product "
               "changes, handoff to engineering"),
            _t("Accessibility", "advanced",
               "WCAG in practice, contrast, keyboard and screen-reader use, designing for "
               "assistive technology rather than retrofitting"),
            _t("Critique & collaboration", "intermediate",
               "Justifying a decision with a user need, taking and giving critique, working "
               "within technical constraints"),
        ],
        _levels(
            "Produces clean, consistent screens and follows an existing system",
            "Runs research, designs full flows including edge states, works fluently with "
            "engineering",
            "Owns the design system and the research practice; defends decisions with evidence "
            "and measured impact",
        ),
        criteria=APPLIED_CRITERIA,
    ),
    _skill(
        "Agile Delivery & Scrum",
        _PRODUCT,
        "Running delivery: planning, flow, and improving how a team works.",
        [
            _t("Frameworks", "intermediate",
               "Scrum roles, events and artefacts; Kanban and flow; choosing between them; "
               "recognising cargo-cult agile"),
            _t("Planning & estimation", "intermediate",
               "Backlog refinement, story slicing, relative estimation, velocity and how it gets "
               "misused, forecasting honestly"),
            _t("Facilitation", "advanced",
               "Running events that are worth attending, retrospectives that lead to change, "
               "surfacing conflict early, handling a dominant voice"),
            _t("Impediments & risk", "advanced",
               "Removing blockers, managing dependencies across teams, escalating well, "
               "protecting a team without hiding problems"),
            _t("Metrics & improvement", "intermediate",
               "Cycle time, throughput, WIP limits, quality signals; using metrics to improve "
               "rather than to judge people"),
            _t("Real-world experience", "intermediate",
               "A team they improved, a failed sprint, a difficult stakeholder or a "
               "reorganisation they navigated"),
        ],
        _levels(
            "Runs the ceremonies and keeps a board healthy",
            "Coaches a team, manages dependencies and risk, uses flow metrics to improve delivery",
            "Improves delivery across teams, changes how an organisation works, and can show the "
            "before and after",
        ),
        criteria=APPLIED_CRITERIA,
    ),
    _skill(
        "Digital Marketing",
        _PRODUCT,
        "Acquiring and retaining customers, and proving what worked.",
        [
            _t("Strategy & positioning", "intermediate",
               "Audience and segmentation, positioning and messaging, choosing channels to fit "
               "the funnel stage and the budget"),
            _t("Performance marketing", "advanced",
               "Paid search and social, targeting, bidding, creative testing, CAC and ROAS, "
               "diagnosing a campaign that stopped working"),
            _t("SEO & content", "intermediate",
               "Search intent, on-page and technical SEO, content strategy, link building, "
               "measuring organic growth"),
            _t("Lifecycle & retention", "intermediate",
               "Email and CRM, segmentation and automation, onboarding, churn and reactivation"),
            _t("Analytics & attribution", "advanced",
               "Tracking setup, attribution models and their limits, cohort analysis, "
               "incrementality, statistical significance in tests"),
            _t("Results", "advanced",
               "A campaign they owned with real numbers — budget, outcome, what they learned "
               "from one that underperformed"),
        ],
        _levels(
            "Executes campaigns on a channel and reports on standard metrics",
            "Owns a channel end to end: strategy, budget, testing, and analysis of results",
            "Owns the mix across channels, reasons about attribution and incrementality, and can "
            "show measured growth",
        ),
        criteria=APPLIED_CRITERIA,
    ),
]


def seed_skills(db: DbSession) -> None:
    """Insert catalog skills that are missing, and refresh stale ones.

    Runs on every startup, so it must be idempotent and must not clobber rubrics
    a user edited through the API: a stored skill is only rewritten when its
    rubric carries a different SEED_VERSION than the catalog. That is also what
    lets an improved rubric reach a database seeded by an older release.
    """
    existing = {s.name: s for s in db.query(models.Skill).all()}
    changed = False

    for entry in CATALOG:
        skill = existing.get(entry["name"])
        if skill is None:
            db.add(models.Skill(**entry))
            changed = True
            continue
        if (skill.rubric or {}).get("seed_version") != SEED_VERSION:
            skill.description = entry["description"]
            skill.rubric = entry["rubric"]
            changed = True

    if changed:
        db.commit()
