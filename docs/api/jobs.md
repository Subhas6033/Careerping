# Public Jobs and Company Directory API

All routes are read-only and relative to `/api/v1`. They require no authentication.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/jobs` | Browse and filter approved active jobs |
| GET | `/jobs/recent` | List approved jobs by discovery time, newest first |
| GET | `/jobs/search` | Search approved jobs with a required keyword |
| GET | `/jobs/:jobId` | Return public details for one job |
| GET | `/companies` | Browse or search approved active companies |
| GET | `/companies/:companyId` | Return public company details |
| GET | `/companies/:companyId/jobs` | Browse an approved company's public jobs |

## Visibility

Publication requires an explicit `isPublic: true` on the job and its company. The job must be active and the company must be active. Missing flags default to private. Source enablement and collection permission do not grant publication rights. Review redistribution rights and the actual content before approving real records. A content-changing job observation withdraws its approval. An unchanged observation advances its internal observation timestamp without withdrawing approval. Use audited withdrawal to hide a job or an entire company's directory and jobs. There is no public write endpoint.

Expired, closed, and hidden jobs return the same 404 as missing jobs. Active status reflects CareerPing's database. Automatic expiration is deferred, so verify availability on the provider's website. Descriptions are plain text with literal angle brackets neutralized. Render them as text. List rows omit the description and other detail-only fields. Optional values are omitted when unavailable, and unknown work mode uses the shared `unspecified` value. Source data, content hashes, operational metadata, and application links with credential-like parameters are excluded.

## Job filters

| Parameter | Meaning |
| --- | --- |
| `q` | MongoDB text search across title, description, location, department, and category. Required on `/jobs/search`. Up to 100 input characters and 10 normalized letter-or-digit terms. Terms are matched with OR semantics, with no phrase, exclusion, or stemming syntax. |
| `title` | Case-insensitive literal title prefix. |
| `location`, `country`, `department`, `category` | Case-insensitive exact literal values. |
| `companyId` | A 24-hex-character MongoDB identifier. The company jobs route takes the company from its path. |
| `workMode`, `employmentType`, `experienceLevel` | Values from the corresponding shared enums. |
| `discoveredFrom`, `discoveredTo` | Inclusive discovery range. Use ISO 8601 timestamps with offsets. |
| `publishedFrom`, `publishedTo` | Inclusive publication range. Records with no publication date do not match a publication range. |
| `sort` | `newest` by default or `oldest`. Both sort by `discoveredAt` with `_id` in the same direction. Recent accepts only `newest`. |
| `limit`, `cursor` | See pagination below. |

Different filters combine with AND. Keyword results use discovery ordering. MongoDB Search and Atlas Search indexes are not required. [MongoDB text search](https://www.mongodb.com/docs/manual/reference/operator/query/text/)

The company directory takes `q` for a case-insensitive literal prefix of name or slug, plus `sort`, `limit`, and `cursor`. Sort defaults to `name_asc` and also supports `name_desc`. Ordering uses the stored name and `_id` as a tie-breaker in the same direction. Company details and job details take no query parameters.

## Pagination

The default limit is 20 and the maximum is 100. Return the last page's `nextCursor` in the next request with the same filters and sort. Page size can change. An absent cursor means the last page, including an empty result. Cursors are opaque, versioned, and bound to the normalized query and resource. They do not authorize access. The API applies visibility rules on every page and omits a total count.

Pagination reads current data. Inserts that sort before the current cursor appear when browsing restarts. Company renames, visibility decisions, and edits between requests can change future pages.

## Examples

```bash
curl 'http://localhost:5000/api/v1/jobs/search?q=platform&workMode=remote&limit=2'
curl 'http://localhost:5000/api/v1/companies?q=CareerPing&sort=name_asc'
curl 'http://localhost:5000/api/v1/companies/64b7eaad904a5d23e342fe03/jobs?country=India'
```

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "64b7eaad904a5d23e342fe06",
        "title": "Synthetic Platform Engineer",
        "company": {
          "id": "64b7eaad904a5d23e342fe03",
          "name": "CareerPing Synthetic Studio",
          "slug": "careerping-synthetic-studio"
        },
        "workMode": "remote",
        "discoveredAt": "2026-11-01T00:00:00.000Z",
        "status": "active"
      }
    ]
  },
  "requestId": "9aa4e623-d8d3-4bea-87df-bd78eb2542f1"
}
```

Malformed input and incompatible cursors return 400. Missing or private records return 404. Unexpected failures return a generic 500. Error bodies and the `X-Request-Id` header carry the same request ID. Jobs and company routes share a limit of 120 requests per minute per client IP per server process. A limit response is 429 and includes rate limit and retry headers. The default proxy trust setting uses the immediate connection's address. A deployment behind a proxy must account for that shared quota. [Express rate limit configuration](https://express-rate-limit.mintlify.app/reference/configuration)

```json
{
  "success": false,
  "error": { "code": "invalid_cursor", "message": "Cursor is invalid or incompatible with these filters" },
  "requestId": "9aa4e623-d8d3-4bea-87df-bd78eb2542f1"
}
```

## Indexes and verification

The API uses partial indexes for public browse, company-scoped browse, directory order, and native text search. The server initializes declared indexes before listening. Existing records require no approval backfill. MongoDB allows one text index per collection, so review any separately managed jobs text index before rolling out. Startup does not drop indexes. Query execution has a two-second MongoDB server limit. Optional filters may run as residual predicates. The API does not use response caching.

See [development fixtures and verification](../deployment/local-development.md) and [index definitions](../database/indexes.md). Authentication, matching, notifications, application tracking, and automatic expiration remain deferred.

### Operator publication

Use the [development publication CLI](../deployment/local-development.md#publication-review). The API has no public approval route. All job reads, including keyword search and company-scoped results, verify the enabled source and matching source generation for CLI-approved jobs. A company withdrawal also clears job approvals. The [publication policy](../architecture/job-collection.md#development-publication-policy) describes legacy flags and migration. Internal revisions, hashes, references, operators and audit events are excluded from all public DTOs.
