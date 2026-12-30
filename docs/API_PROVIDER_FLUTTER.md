# ProHelper API — Service Provider (Flutter)

Everything the Flutter app needs to build the **service provider** screens:

1. Load categories and their service types
2. Get AI suggestions for a draft profile
3. Become a service provider (NIC upload)
4. View the provider profile
5. Edit the provider profile
6. Switch between customer and provider mode

This file was written from the server source (`src/modules/providers/**`, `src/modules/service-categories/**`). If the server changes, update this file too.

---

## 1. Basics

| Item | Value |
|---|---|
| Base URL | `http://<host>:5001/api/v1` (Android emulator: `http://10.0.2.2:5001/api/v1`, iOS simulator: `http://localhost:5001/api/v1`) |
| Auth | Every `/providers/*` call needs `Authorization: Bearer <accessToken>` (from `POST /auth/login`) |
| Body | JSON, **except** `POST /providers/me`, which is `multipart/form-data` |
| IDs | UUID strings |
| Dates | ISO-8601 UTC, e.g. `"2026-11-26T07:34:35.000Z"` |
| Money | `hourlyRate` is a **whole number of rupees** (no decimals) |

### 1.1 Response envelope

```json
{ "success": true, "data": { } }
```
```json
{ "success": false, "error": { "message": "Human readable message" } }
```
Validation errors (400) also include `details`, with a list of messages for each field:
```json
{
  "success": false,
  "error": {
    "message": "Invalid request",
    "details": { "bio": ["Too small: expected string to have >=20 characters"] }
  }
}
```
Show `details[field][0]` under the matching form field. Otherwise show `message` in a snackbar.

### 1.2 Enums

| Enum | Values |
|---|---|
| `serviceCoverage` | `ISLAND_WIDE`, `NEARBY` (**case-sensitive**: send upper case) |
| `verificationStatus` | `PENDING`, `APPROVED`, `REJECTED` |
| `activeMode` | `CUSTOMER`, `PROVIDER` |

Suggested UI labels: `ISLAND_WIDE` → "Island-wide", `NEARBY` → "Near my location".

---

## 2. Endpoint summary

| # | Method | Path | Auth | Body | Purpose |
|---|---|---|---|---|---|
| C1 | GET | `/service-categories` | – | – | Categories with their service types |
| P1 | POST | `/providers/me/suggestions` | ✅ | JSON | AI suggestions (nothing is saved) |
| P2 | POST | `/providers/me` | ✅ | **multipart** | Become a provider |
| P3 | GET | `/providers/me` | ✅ | – | My provider profile |
| P4 | PATCH | `/providers/me` | ✅ | JSON | Edit my provider profile |
| B1 | GET | `/providers/random` | ✅ | – | Random providers for the customer home screen |
| B2 | GET | `/providers` | ✅ | – | Browse providers with filters (location, category, hourly rate) |
| B3 | GET | `/providers/:id` | ✅ | – | One provider's public profile |
| U2 | PATCH | `/users/me/active-mode` | ✅ | JSON | Switch customer/provider mode |

---

## 3. Data model the screens work with

```
ServiceCategory (e.g. "Plumbing")
 └─ ServiceType[]  (e.g. "Pipe repair", "Water heater installation")   ← "service type tags"

ProviderProfile
 ├─ categories[]     1–10   chosen from ServiceCategory
 ├─ serviceTypes[]   1–15   chosen ONLY from the service types of the chosen categories
 ├─ specialization   short label, e.g. "Residential Plumber" (AI-suggested, editable)
 └─ skills[]         up to 8 free-text tags (AI-suggested, editable)
```

**Rule:** every selected service type must belong to one of the selected categories, or the server returns 400.

---

## 4. Endpoints

### C1. List categories — `GET /service-categories`

Public, not paginated, sorted by name. Each category includes its **active** service types, also sorted by name.

Response **200**:
```json
{
  "success": true,
  "data": [
    {
      "id": "c3…",
      "name": "Plumbing",
      "slug": "plumbing",
      "description": null,
      "serviceTypes": [
        { "id": "t1…", "name": "Pipe repair", "slug": "pipe-repair" },
        { "id": "t2…", "name": "Water heater installation", "slug": "water-heater-installation" }
      ]
    }
  ]
}
```
- Load these IDs from this endpoint every time. **Never hard-code IDs**, because they differ between databases.
- Cache the list for the whole onboarding flow. The service-type picker uses it to show only the types of the selected categories.

---

### P1. AI suggestions — `POST /providers/me/suggestions`

An optional helper. The user fills part of the form, and the server suggests a **specialization**, **skills**, **categories** and **service types**. **Nothing is saved.** The user reviews the suggestions and then submits P2 or P4.

- Rate limit: **30 per IP per hour** (429 after that).
- **Slow:** the server retries the AI up to 3 times with a 10 s timeout on each try, so a call can take **up to about 35 s**. Set `receiveTimeout` on this call to **40 s** and show a loader ("Analyzing your profile…").

Request (JSON):
```json
{
  "bio": "I fix leaking pipes, install water heaters and repair bathroom fittings around Colombo.",
  "businessName": "Nimal Plumbing",
  "yearsOfExperience": 5,
  "categoryIds": ["c3…"]
}
```

| Field | Required | Rules |
|---|---|---|
| `bio` | ✅ | 20–1000 characters (after trimming) |
| `businessName` | ❌ | 2–100 characters. Leave it out if empty |
| `yearsOfExperience` | ❌ | integer 0–60 |
| `categoryIds` | ❌ | JSON array of 1–10 UUIDs. Leave it out if none are selected (an empty `[]` fails) |

The more fields you send, the better the suggestions.

Response **200**:
```json
{
  "success": true,
  "data": {
    "specialization": "Residential Plumber",
    "skills": ["Pipe repair", "Water heater installation", "Bathroom fittings"],
    "suggestedCategories": [
      { "id": "c3…", "name": "Plumbing", "slug": "plumbing" }
    ],
    "suggestedServiceTypes": [
      { "id": "t1…", "name": "Pipe repair", "slug": "pipe-repair" },
      { "id": "t2…", "name": "Water heater installation", "slug": "water-heater-installation" }
    ]
  }
}
```
- `skills`: at most 8, with duplicates removed.
- `suggestedCategories` and `suggestedServiceTypes` contain only real, active records, so their IDs can go straight into P2 or P4.
- When the AI response is unusable, the server still returns **200** with `""` and empty arrays. Treat this as "no suggestions".

**How to use the result in the UI**
1. Fill the `specialization` text field and leave it editable.
2. Show `skills` as removable chips, and let the user add more chips up to 8.
3. Pre-select `suggestedCategories` in the category picker.
4. Pre-select `suggestedServiceTypes` in the service-type picker. Before submitting, drop any type whose category the user has deselected.

Errors: `400` validation · `429` "Too many suggestion requests, try again later" · `502` "AI service is busy, please try again" / "AI service returned an error" / "AI service returned no result" · `503` "AI suggestions are not configured".
On a 502 or 503, hide the AI section and let the user fill the form by hand. **The form must never depend on this endpoint.**

---

### P2. Become a provider — `POST /providers/me` (`multipart/form-data`)

In a single step, this creates the provider profile, links its categories and service types, stores the NIC verification and switches the user's `activeMode` to `PROVIDER`.

**Text fields.** Multipart sends every value as a string, and the server converts numbers.

| Field | Required | Rules |
|---|---|---|
| `bio` | ✅ | 20–1000 characters |
| `yearsOfExperience` | ✅ | integer 0–60 |
| `hourlyRate` | ✅ | integer 1–1,000,000 (rupees, no decimals) |
| `location` | ✅ | 2–100 characters (base town/city, e.g. "Colombo 05") |
| `serviceCoverage` | ✅ | `ISLAND_WIDE` or `NEARBY` |
| `nicNumber` | ✅ | Sri Lankan NIC: 9 digits + `V`/`X` (old format) or 12 digits (new format). Lower-case `v`/`x` is accepted |
| `categoryIds` | ✅ | 1–10 UUIDs. **Repeat the key once per ID** |
| `serviceTypeIds` | ✅ | 1–15 UUIDs, each one belonging to a selected category. **Repeat the key once per ID** |
| `businessName` | ❌ | 2–100 characters. **Leave the field out if it is empty**; `""` fails validation |
| `specialization` | ❌ | up to 60 characters |
| `skills` | ❌ | up to 8 entries, each 1–40 characters. **Repeat the key once per skill**. Duplicates are removed without regard to case |

**File fields**

| Field | Required | Rules |
|---|---|---|
| `nicFront` | ✅ | 1 image: JPEG, PNG or WEBP, at most 5 MB |
| `nicBack` | ✅ | 1 image: JPEG, PNG or WEBP, at most 5 MB |

⚠️ The server checks each file part's **MIME type**. Set `contentType` on every `MultipartFile` (see §6). Without it, Dio sends `application/octet-stream` and the upload is rejected.

Response **201**:
```json
{
  "success": true,
  "data": {
    "activeMode": "PROVIDER",
    "profile": {
      "id": "9d2e…",
      "businessName": "Nimal Plumbing",
      "bio": "I fix leaking pipes, install water heaters…",
      "yearsOfExperience": 5,
      "hourlyRate": 2500,
      "location": "Colombo",
      "serviceCoverage": "NEARBY",
      "specialization": "Residential Plumber",
      "skills": ["Pipe repair", "Water heater installation"],
      "verificationStatus": "PENDING",
      "createdAt": "2026-11-26T07:34:35.000Z",
      "updatedAt": "2026-11-26T07:34:35.000Z",
      "categories": [
        { "id": "c3…", "name": "Plumbing", "slug": "plumbing" }
      ],
      "serviceTypes": [
        { "id": "t1…", "name": "Pipe repair", "slug": "pipe-repair" }
      ]
    }
  }
}
```
After a 201, update the local user to `isProvider = true` and `activeMode = PROVIDER`, then open the provider home with a **"Verification pending"** banner.

Errors:
| Status | Message |
|---|---|
| 400 | validation (see `details`) |
| 400 | "NIC front and back images are required" |
| 400 | "Only JPEG, PNG or WEBP images are allowed" |
| 400 | "One or more service categories are invalid or inactive" |
| 400 | "One or more service types are invalid or do not belong to a selected category" |
| 400 | "Unexpected field" (a file was sent under a name other than `nicFront`/`nicBack`, or more than one file per field) |
| 409 | "You already have a provider profile" |
| 413 | "File too large" (image over 5 MB). Compress the image before uploading |

---

### P3. My provider profile — `GET /providers/me`

Response **200**: the same object as `data.profile` in P2. NIC data is **never** returned.

Errors: `404` "Provider profile not found" (the user has not become a provider yet, so show the "Become a provider" entry point).

---

### P4. Edit my provider profile — `PATCH /providers/me` (JSON)

Send **only the fields that changed**, with at least one field.

```json
{
  "hourlyRate": 3000,
  "serviceCoverage": "ISLAND_WIDE",
  "specialization": "Plumber & Electrician",
  "skills": ["Pipe repair", "Wiring"],
  "categoryIds": ["c3…", "e5…"],
  "serviceTypeIds": ["t1…", "t9…"],
  "businessName": null
}
```

| Field | Rules |
|---|---|
| `businessName` | 2–100 characters, or `null` to clear it |
| `bio` | 20–1000 |
| `yearsOfExperience` | int 0–60 |
| `hourlyRate` | int 1–1,000,000 |
| `location` | 2–100 |
| `serviceCoverage` | `ISLAND_WIDE` / `NEARBY` |
| `specialization` | up to 60 characters (`""` clears it to empty) |
| `skills` | JSON array, up to 8 entries of 1–40 characters each. **Replaces** the whole list (`[]` clears it) |
| `categoryIds` | JSON array of 1–10 UUIDs. **Replaces** the whole list |
| `serviceTypeIds` | JSON array of 1–15 UUIDs. **Replaces** the whole list. Checked against the `categoryIds` in the same request, or against the saved categories when `categoryIds` is not sent |

The NIC **cannot** be changed through this endpoint.

> **App rule:** whenever the user changes categories, **also send `serviceTypeIds`** (after removing types whose category was deselected). The server does not remove orphaned service types when only `categoryIds` is sent.

Response **200**: the updated profile, in the same shape as P3.

Errors: `400` "Provide at least one field to update" · validation · invalid categories or service types (same messages as P2) · `404` "Provider profile not found".

---

### Public provider profiles (customer side): B1–B3

B1–B3 return a **public profile**. It is a smaller object than P3 and never includes NIC data, `userId`, email or mobile number.

```json
{
  "id": "3895e121-…",
  "providerName": "Kushan Bandara",
  "businessName": "Kushan Plumbing",
  "bio": "I fix pipelines and drainage systems …",
  "specialization": "Residential Plumber",
  "yearsOfExperience": 5,
  "hourlyRate": 2000,
  "location": "Colombo",
  "serviceCoverage": "NEARBY",
  "isVerified": true,
  "categories":   [{ "id": "c3…", "name": "Plumbing", "slug": "plumbing" }],
  "serviceTypes": [{ "id": "t1…", "name": "Pipe repair", "slug": "pipe_repair" }],
  "skills":       [{ "id": "s1…", "name": "Leak detection" }]
}
```

- `providerName` is the account name. Show `businessName` as the title when it is set, otherwise `providerName`.
- `isVerified` is `true` only after an admin approves the NIC, so use it for a "Verified" badge. Unverified (pending) providers are listed too, because the approval flow is not built yet. Rejected providers and suspended accounts are never returned.
- `skills` holds the top 3 only, as on P3.
- B1 and B2 never include the logged-in user's own provider profile. B3 does return it, so a provider can preview how customers see them.

### B1. Random providers (home screen): `GET /providers/random`

| Query | Rules |
|---|---|
| `limit` | optional, int 1–20, default `10` |

Response **200**: `data` is an array of public profiles in random order. Every call returns a new random set, and an empty array `[]` if there are no providers.

Errors: `400` invalid `limit`.

### B2. Browse with filters: `GET /providers`

Every filter is optional. Filters combine with AND, and empty values (`?location=`) are ignored.

| Query | Rules |
|---|---|
| `location` | 1–100 characters. Case-insensitive **partial** match: `colombo` finds "Colombo 05" |
| `categoryId` | UUID from C1. Only providers in that category |
| `minRate` | int 0–1,000,000. `hourlyRate >= minRate` |
| `maxRate` | int 0–1,000,000. `hourlyRate <= maxRate`. Must be ≥ `minRate` |
| `page` | int ≥ 1, default `1` |
| `limit` | int 1–50, default `20` |

Example: `GET /providers?location=colombo&categoryId=c3…&minRate=1000&maxRate=5000&page=1`

Response **200**:
```json
{
  "items": [ /* public profiles, newest first */ ],
  "pagination": { "page": 1, "limit": 20, "total": 42, "totalPages": 3 }
}
```
Load more while `page < totalPages`. When nothing matches, `items` is `[]` and `total` is `0`.

Errors: `400` with `details` per field, e.g. `{"minRate": ["minRate cannot be greater than maxRate"]}` or `{"categoryId": ["Invalid category id"]}`.

### B3. One provider: `GET /providers/:id`

`:id` is the `id` from a B1/B2 item. Response **200**: one public profile.

Errors: `400` "Invalid provider id" (not a UUID) · `404` "Provider not found" (no such provider, or the provider is hidden).

---

### U2. Switch mode — `PATCH /users/me/active-mode`

```json
{ "mode": "PROVIDER" }
```
Response **200**: the user object (same as `GET /users/me`) with the new `activeMode`.
Errors: `403` "Create a provider profile before switching to provider mode".

---

### Common errors on every provider call

| Status | When | App action |
|---|---|---|
| 401 | missing, invalid or expired token (tokens last **15 min** and there is no refresh token) | clear the token and go to Login |
| 403 | account suspended | show a message and log out |
| 500 | server error | "Something went wrong, try again" |

---

## 5. Screens and flows

### 5.1 Become a provider (multi-step form)

```
Step 1 – About your work
  businessName (optional), bio, yearsOfExperience
  [Get AI suggestions] → P1 (send bio + whatever else is filled)

Step 2 – Services
  Category multi-select (from C1, 1–10)
  Service-type multi-select: only types of the selected categories (1–15)
  specialization text field, skills chips (≤ 8)
  → pre-filled from P1 when it was used

Step 3 – Pricing & area
  hourlyRate (Rs, whole number), location, serviceCoverage (Island-wide / Nearby)

Step 4 – Identity verification
  nicNumber, NIC front photo, NIC back photo (camera or gallery)

Submit → P2 (multipart)
  201 → user.isProvider = true, activeMode = PROVIDER → Provider home ("Verification pending")
  400 with details → jump back to the step that owns the field
```

Field → step mapping for jumping to `details` errors:
`businessName, bio, yearsOfExperience` → 1 · `categoryIds, serviceTypeIds, specialization, skills` → 2 · `hourlyRate, location, serviceCoverage` → 3 · `nicNumber` → 4.

### 5.2 Provider home / profile

```
GET /providers/me
  200 → show the profile with a verificationStatus badge:
        PENDING  → amber "Verification pending – we're reviewing your NIC"
        APPROVED → green "Verified"
        REJECTED → red "Verification rejected"
  404 → user is not a provider → show "Become a service provider"
```

### 5.3 Edit profile

Pre-fill the form from P3. On save, compare the form with the original profile and send only the changed fields (P4). If categories changed, always send `serviceTypeIds` as well.

### 5.4 Mode toggle (drawer or profile screen)

- `isProvider == false` → show **"Become a service provider"** (starts 5.1)
- `isProvider == true` → show **"Switch to provider/customer mode"** → U2 → route to the matching home screen

---

## 6. Dart reference code (Dio)

`pubspec.yaml`:
```yaml
dependencies:
  dio: ^5.7.0
  flutter_secure_storage: ^9.2.2
  http_parser: ^4.0.2   # MediaType for multipart
  image_picker: ^1.1.2
```

### 6.1 Models

```dart
class ServiceTypeTag {
  final String id, name, slug;
  ServiceTypeTag({required this.id, required this.name, required this.slug});
  factory ServiceTypeTag.fromJson(Map<String, dynamic> j) =>
      ServiceTypeTag(id: j['id'], name: j['name'], slug: j['slug']);
}

class ServiceCategory {
  final String id, name, slug;
  final String? description;
  final List<ServiceTypeTag> serviceTypes; // only filled by GET /service-categories
  ServiceCategory({
    required this.id, required this.name, required this.slug,
    this.description, this.serviceTypes = const [],
  });
  factory ServiceCategory.fromJson(Map<String, dynamic> j) => ServiceCategory(
        id: j['id'], name: j['name'], slug: j['slug'],
        description: j['description'],
        serviceTypes: (j['serviceTypes'] as List? ?? const [])
            .map((t) => ServiceTypeTag.fromJson(t)).toList(),
      );
}

class ProfileSuggestion {
  final String specialization;
  final List<String> skills;
  final List<ServiceCategory> suggestedCategories;
  final List<ServiceTypeTag> suggestedServiceTypes;
  ProfileSuggestion({
    required this.specialization, required this.skills,
    required this.suggestedCategories, required this.suggestedServiceTypes,
  });
  factory ProfileSuggestion.fromJson(Map<String, dynamic> j) => ProfileSuggestion(
        specialization: j['specialization'] ?? '',
        skills: List<String>.from(j['skills'] ?? const []),
        suggestedCategories: (j['suggestedCategories'] as List? ?? const [])
            .map((c) => ServiceCategory.fromJson(c)).toList(),
        suggestedServiceTypes: (j['suggestedServiceTypes'] as List? ?? const [])
            .map((t) => ServiceTypeTag.fromJson(t)).toList(),
      );
  bool get isEmpty => specialization.isEmpty && skills.isEmpty &&
      suggestedCategories.isEmpty && suggestedServiceTypes.isEmpty;
}

enum ServiceCoverage { ISLAND_WIDE, NEARBY }
enum VerificationStatus { PENDING, APPROVED, REJECTED }

class ProviderProfile {
  final String id, bio, location;
  final String? businessName, specialization;
  final int yearsOfExperience, hourlyRate;
  final ServiceCoverage serviceCoverage;
  final VerificationStatus verificationStatus;
  final List<String> skills;
  final List<ServiceCategory> categories;
  final List<ServiceTypeTag> serviceTypes;
  final DateTime createdAt, updatedAt;

  ProviderProfile({
    required this.id, required this.bio, required this.location,
    required this.yearsOfExperience, required this.hourlyRate,
    required this.serviceCoverage, required this.verificationStatus,
    required this.skills, required this.categories, required this.serviceTypes,
    required this.createdAt, required this.updatedAt,
    this.businessName, this.specialization,
  });

  factory ProviderProfile.fromJson(Map<String, dynamic> j) => ProviderProfile(
        id: j['id'], bio: j['bio'], location: j['location'],
        businessName: j['businessName'], specialization: j['specialization'],
        yearsOfExperience: j['yearsOfExperience'], hourlyRate: j['hourlyRate'],
        serviceCoverage: ServiceCoverage.values.byName(j['serviceCoverage']),
        verificationStatus: VerificationStatus.values.byName(j['verificationStatus']),
        // skills arrive as objects {id, name}
        skills: (j['skills'] as List? ?? const []).map((s) => s['name'] as String).toList(),
        categories: (j['categories'] as List).map((c) => ServiceCategory.fromJson(c)).toList(),
        serviceTypes: (j['serviceTypes'] as List? ?? const [])
            .map((t) => ServiceTypeTag.fromJson(t)).toList(),
        createdAt: DateTime.parse(j['createdAt']),
        updatedAt: DateTime.parse(j['updatedAt']),
      );
}

/// B1–B3: a provider as customers see it.
class PublicProvider {
  final String id, providerName, bio, location;
  final String? businessName, specialization;
  final int yearsOfExperience, hourlyRate;
  final ServiceCoverage serviceCoverage;
  final bool isVerified;
  final List<String> skills;
  final List<ServiceCategory> categories;
  final List<ServiceTypeTag> serviceTypes;

  PublicProvider({
    required this.id, required this.providerName, required this.bio,
    required this.location, required this.yearsOfExperience,
    required this.hourlyRate, required this.serviceCoverage,
    required this.isVerified, required this.skills,
    required this.categories, required this.serviceTypes,
    this.businessName, this.specialization,
  });

  /// Title for cards: the business name if set, otherwise the person's name.
  String get displayName =>
      (businessName?.isNotEmpty ?? false) ? businessName! : providerName;

  factory PublicProvider.fromJson(Map<String, dynamic> j) => PublicProvider(
        id: j['id'], providerName: j['providerName'], bio: j['bio'],
        location: j['location'],
        businessName: j['businessName'], specialization: j['specialization'],
        yearsOfExperience: j['yearsOfExperience'], hourlyRate: j['hourlyRate'],
        serviceCoverage: ServiceCoverage.values.byName(j['serviceCoverage']),
        isVerified: j['isVerified'] == true,
        skills: (j['skills'] as List? ?? const [])
            .map((s) => s['name'] as String).toList(),
        categories: (j['categories'] as List? ?? const [])
            .map((c) => ServiceCategory.fromJson(c)).toList(),
        serviceTypes: (j['serviceTypes'] as List? ?? const [])
            .map((t) => ServiceTypeTag.fromJson(t)).toList(),
      );
}

class ProviderPage {
  final List<PublicProvider> items;
  final int page, totalPages, total;
  ProviderPage({required this.items, required this.page,
      required this.totalPages, required this.total});
  bool get hasMore => page < totalPages;
  factory ProviderPage.fromJson(Map<String, dynamic> j) => ProviderPage(
        items: (j['items'] as List).map((p) => PublicProvider.fromJson(p)).toList(),
        page: j['pagination']['page'],
        totalPages: j['pagination']['totalPages'],
        total: j['pagination']['total'],
      );
}
```

### 6.2 Provider repository

This uses an `ApiClient` with a Dio instance, a Bearer-token interceptor and an `ApiException` that reads the error envelope (see `API_FLUTTER.md` §8.1). `client.call<T>()` returns `data` from the envelope or throws `ApiException`.

```dart
import 'package:dio/dio.dart';
import 'package:http_parser/http_parser.dart';
import 'package:image_picker/image_picker.dart';

class ProviderApi {
  ProviderApi(this.client);
  final ApiClient client;
  Dio get _dio => client.dio;

  /// C1 – categories with their service types.
  Future<List<ServiceCategory>> categories() async {
    final list = await client.call<List<dynamic>>(() => _dio.get('/service-categories'));
    return list.map((c) => ServiceCategory.fromJson(c)).toList();
  }

  /// P1 – AI suggestions. Slow: allow up to 40 s.
  Future<ProfileSuggestion> suggest({
    required String bio,
    String? businessName,
    int? yearsOfExperience,
    List<String> categoryIds = const [],
  }) async {
    final data = await client.call<Map<String, dynamic>>(() => _dio.post(
          '/providers/me/suggestions',
          data: {
            'bio': bio.trim(),
            if (businessName != null && businessName.trim().isNotEmpty)
              'businessName': businessName.trim(),
            if (yearsOfExperience != null) 'yearsOfExperience': yearsOfExperience,
            if (categoryIds.isNotEmpty) 'categoryIds': categoryIds,
          },
          options: Options(receiveTimeout: const Duration(seconds: 40)),
        ));
    return ProfileSuggestion.fromJson(data);
  }

  /// P2 – become a provider (multipart).
  Future<ProviderProfile> becomeProvider({
    String? businessName,
    required String bio,
    required int yearsOfExperience,
    required int hourlyRate,
    required String location,
    required ServiceCoverage serviceCoverage,
    required String nicNumber,
    required List<String> categoryIds,
    required List<String> serviceTypeIds,
    String? specialization,
    List<String> skills = const [],
    required XFile nicFront,
    required XFile nicBack,
  }) async {
    final form = FormData();
    form.fields.addAll([
      if (businessName != null && businessName.trim().isNotEmpty)
        MapEntry('businessName', businessName.trim()),
      MapEntry('bio', bio.trim()),
      MapEntry('yearsOfExperience', '$yearsOfExperience'),
      MapEntry('hourlyRate', '$hourlyRate'),
      MapEntry('location', location.trim()),
      MapEntry('serviceCoverage', serviceCoverage.name),
      MapEntry('nicNumber', nicNumber.trim()),
      if (specialization != null && specialization.trim().isNotEmpty)
        MapEntry('specialization', specialization.trim()),
      // Repeat the key once per value.
      for (final id in categoryIds) MapEntry('categoryIds', id),
      for (final id in serviceTypeIds) MapEntry('serviceTypeIds', id),
      for (final s in skills) MapEntry('skills', s.trim()),
    ]);
    form.files.addAll([
      MapEntry('nicFront', await _image(nicFront)),
      MapEntry('nicBack', await _image(nicBack)),
    ]);

    final data = await client.call<Map<String, dynamic>>(
        () => _dio.post('/providers/me', data: form)); // Dio sets the multipart content type
    return ProviderProfile.fromJson(data['profile']);
  }

  /// P3 – my provider profile. Throws ApiException(404) if not a provider.
  Future<ProviderProfile> myProfile() async => ProviderProfile.fromJson(
      await client.call<Map<String, dynamic>>(() => _dio.get('/providers/me')));

  /// P4 – pass only the changed fields, e.g. {'hourlyRate': 3000}.
  /// Use {'businessName': null} to clear the business name.
  Future<ProviderProfile> updateProfile(Map<String, dynamic> changes) async =>
      ProviderProfile.fromJson(await client.call<Map<String, dynamic>>(
          () => _dio.patch('/providers/me', data: changes)));

  /// B1 – random providers for the home screen.
  Future<List<PublicProvider>> randomProviders({int limit = 10}) async {
    final list = await client.call<List<dynamic>>(
        () => _dio.get('/providers/random', queryParameters: {'limit': limit}));
    return list.map((p) => PublicProvider.fromJson(p)).toList();
  }

  /// B2 – browse with filters. Leave a filter null to skip it.
  Future<ProviderPage> searchProviders({
    String? location,
    String? categoryId,
    int? minRate,
    int? maxRate,
    int page = 1,
    int limit = 20,
  }) async {
    final data = await client.call<Map<String, dynamic>>(() => _dio.get(
          '/providers',
          queryParameters: {
            if (location != null && location.trim().isNotEmpty) 'location': location.trim(),
            if (categoryId != null) 'categoryId': categoryId,
            if (minRate != null) 'minRate': minRate,
            if (maxRate != null) 'maxRate': maxRate,
            'page': page,
            'limit': limit,
          },
        ));
    return ProviderPage.fromJson(data);
  }

  /// B3 – one provider. Throws ApiException(404) if not found or hidden.
  Future<PublicProvider> provider(String id) async => PublicProvider.fromJson(
      await client.call<Map<String, dynamic>>(() => _dio.get('/providers/$id')));

  /// U2 – switch mode. Returns the raw user map (parse with your AppUser model).
  Future<Map<String, dynamic>> setActiveMode(String mode /* CUSTOMER | PROVIDER */) =>
      client.call<Map<String, dynamic>>(
          () => _dio.patch('/users/me/active-mode', data: {'mode': mode}));

  Future<MultipartFile> _image(XFile file) async {
    final ext = file.name.split('.').last.toLowerCase();
    final subtype = switch (ext) { 'png' => 'png', 'webp' => 'webp', _ => 'jpeg' };
    return MultipartFile.fromBytes(
      await file.readAsBytes(),
      filename: file.name,
      contentType: MediaType('image', subtype), // the server checks this
    );
  }
}
```

### 6.3 Helpers for the form

```dart
/// Service types the user can pick, given the selected categories.
List<ServiceTypeTag> availableTypes(List<ServiceCategory> all, Set<String> selectedCategoryIds) =>
    all.where((c) => selectedCategoryIds.contains(c.id))
       .expand((c) => c.serviceTypes)
       .toList();

/// Drop selected types whose category is no longer selected.
Set<String> pruneTypes(List<ServiceCategory> all, Set<String> selectedCategoryIds,
        Set<String> selectedTypeIds) {
  final allowed = availableTypes(all, selectedCategoryIds).map((t) => t.id).toSet();
  return selectedTypeIds.intersection(allowed);
}

/// Build the PATCH body from the original profile and the edited values.
Map<String, dynamic> diffProfile(ProviderProfile o, {
  String? businessName, required String bio, required int years, required int rate,
  required String location, required ServiceCoverage coverage, required String specialization,
  required List<String> skills, required Set<String> categoryIds, required Set<String> typeIds,
}) {
  bool sameSet(Iterable<String> a, Iterable<String> b) =>
      a.toSet().length == b.toSet().length && a.toSet().containsAll(b);
  final m = <String, dynamic>{};
  final bn = (businessName?.trim().isEmpty ?? true) ? null : businessName!.trim();
  if (bn != o.businessName) m['businessName'] = bn;
  if (bio.trim() != o.bio) m['bio'] = bio.trim();
  if (years != o.yearsOfExperience) m['yearsOfExperience'] = years;
  if (rate != o.hourlyRate) m['hourlyRate'] = rate;
  if (location.trim() != o.location) m['location'] = location.trim();
  if (coverage != o.serviceCoverage) m['serviceCoverage'] = coverage.name;
  if (specialization.trim() != (o.specialization ?? '')) m['specialization'] = specialization.trim();
  if (skills.join('|') != o.skills.join('|')) m['skills'] = skills;
  final catsChanged = !sameSet(categoryIds, o.categories.map((c) => c.id));
  if (catsChanged) m['categoryIds'] = categoryIds.toList();
  // Always send the types together with the categories (see the P4 app rule).
  if (catsChanged || !sameSet(typeIds, o.serviceTypes.map((t) => t.id))) {
    m['serviceTypeIds'] = typeIds.toList();
  }
  return m; // if empty, there is nothing to save, so skip the request
}
```

Pick NIC photos at a size the server accepts:
```dart
final img = await ImagePicker().pickImage(
  source: ImageSource.camera, imageQuality: 80, maxWidth: 1600,
);
```

---

## 7. Client-side validation (matches the server)

```dart
final nicRe = RegExp(r'^([0-9]{9}[VvXx]|[0-9]{12})$');

String? vBusinessName(String v) { final t = v.trim(); return t.isEmpty || (t.length >= 2 && t.length <= 100) ? null : 'Business name must be 2–100 characters'; }
String? vBio(String v)       => v.trim().length < 20 || v.trim().length > 1000 ? 'Describe your work in 20–1000 characters' : null;
String? vYears(int? v)       => v == null || v < 0 || v > 60 ? 'Years must be 0–60' : null;
String? vRate(int? v)        => v == null || v < 1 || v > 1000000 ? 'Enter a valid hourly rate (Rs)' : null;
String? vLocation(String v)  => v.trim().length < 2 || v.trim().length > 100 ? 'Enter your location' : null;
String? vNic(String v)       => nicRe.hasMatch(v.trim()) ? null : 'Invalid NIC number';
String? vSpecialization(String v) => v.trim().length > 60 ? 'Max 60 characters' : null;
String? vSkill(String v)     => v.trim().isEmpty || v.trim().length > 40 ? 'Skill must be 1–40 characters' : null;
String? vCategories(Set s)   => s.isEmpty || s.length > 10 ? 'Pick 1–10 categories' : null;
String? vServiceTypes(Set s) => s.isEmpty || s.length > 15 ? 'Pick 1–15 services' : null;
// skills: max 8 chips · images: jpeg/png/webp, ≤ 5 MB, both NIC sides required
```

---

## 8. Not available yet

- **Work samples / portfolio:** the database table exists, but there are no endpoints for it yet.
- **Viewing NIC images:** the images are stored privately and no endpoint serves them.
- **Verification approval:** there is no admin API yet, so `verificationStatus` stays `PENDING` (and `isVerified` stays `false` in B1–B3).
- **Smart matching for a job** (ranked, with reasons): not built yet. B2 is a plain filter, not a recommendation.
- **Refresh token:** tokens expire after 15 minutes, and the user has to log in again.
