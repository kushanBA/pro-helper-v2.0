# ProHelper API — Flutter Integration Guide

How the Flutter app talks to the `prohelper-server` backend for the features built so far:

1. Register and log in
2. Current user and switching between customer and provider mode
3. Service categories
4. Become a service provider (NIC upload) with AI profile suggestions
5. View and edit the provider profile
6. Customers browsing providers: random on the home screen, filtered browse, one provider's profile

Everything in this file comes from the server source code (`src/modules/**`). If the server changes, update this file too.

---

## 1. Basics

| Item | Value |
|---|---|
| Base URL (local) | `http://<host>:5001/api/v1` |
| Android emulator host | `10.0.2.2` → `http://10.0.2.2:5001/api/v1` |
| iOS simulator host | `localhost` → `http://localhost:5001/api/v1` |
| Real device | the computer's LAN IP, e.g. `http://192.168.1.20:5001/api/v1` |
| Body format | JSON (`Content-Type: application/json`), except **Become a provider**, which uses `multipart/form-data` |
| Auth | `Authorization: Bearer <accessToken>` |
| Token lifetime | **15 minutes** by default (`JWT_EXPIRES_IN`). There is **no refresh token** yet. |

> Android: plain `http://` needs `android:usesCleartextTraffic="true"` in `AndroidManifest.xml` for local development.

### 1.1 Response envelope

Every response uses one of two shapes.

**Success**
```json
{ "success": true, "data": { } }
```

**Error**
```json
{ "success": false, "error": { "message": "Human readable message" } }
```

**Validation error (400)**: `details` lists the problems for each field:
```json
{
  "success": false,
  "error": {
    "message": "Invalid request",
    "details": {
      "email": ["Invalid email address"],
      "password": ["Too small: expected string to have >=8 characters"]
    }
  }
}
```
`details` appears only on validation errors. Show `details[field][0]` under the matching form field, and show `message` otherwise.

### 1.2 Status codes used

| Code | Meaning in this API |
|---|---|
| 200 | OK |
| 201 | Created (register, become a provider) |
| 400 | Validation failed (body, query string or path id), malformed JSON, invalid categories, missing or invalid image |
| 401 | Missing, invalid or expired token; wrong email or password; account deleted |
| 403 | Account suspended; switching to provider mode without a provider profile |
| 404 | Provider profile not found (`/providers/me`); provider not found or hidden (`/providers/:id`) |
| 409 | Email already registered; provider profile already exists |
| 413 | Image larger than 5 MB, or request body too large |
| 429 | Rate limit hit (see each endpoint) |
| 500 | Server error |
| 502 | AI service failed or timed out (suggestions only) |
| 503 | AI is not configured on the server (suggestions only) |

**App rule:** on **401** from any protected endpoint, clear the stored token and send the user to Login (the token has probably expired).

### 1.3 Enums (send and expect these exact strings)

| Enum | Values |
|---|---|
| `role` | `USER`, `ADMIN` |
| `gender` | `MALE`, `FEMALE`, `OTHER` (input is case-insensitive) |
| `status` | `ACTIVE`, `SUSPENDED` |
| `activeMode` | `CUSTOMER`, `PROVIDER` (input is case-insensitive) |
| `serviceCoverage` | `ISLAND_WIDE`, `NEARBY` (**case-sensitive**, send upper case) |
| `verificationStatus` | `PENDING`, `APPROVED`, `REJECTED` |

Dates are ISO-8601 UTC strings, e.g. `"2026-11-15T09:03:00.000Z"`. IDs are UUID strings.

---

## 2. Endpoint summary

| # | Method | Path | Auth | Body |
|---|---|---|---|---|
| A1 | POST | `/auth/register` | – | JSON |
| A2 | POST | `/auth/login` | – | JSON |
| U1 | GET | `/users/me` | ✅ | – |
| U2 | PATCH | `/users/me/active-mode` | ✅ | JSON |
| C1 | GET | `/service-categories` | – | – |
| P1 | POST | `/providers/me/suggestions` | ✅ | JSON |
| P2 | POST | `/providers/me` | ✅ | **multipart** |
| P3 | GET | `/providers/me` | ✅ | – |
| P4 | PATCH | `/providers/me` | ✅ | JSON |
| B1 | GET | `/providers/random` | ✅ | – (query) |
| B2 | GET | `/providers` | ✅ | – (query) |
| B3 | GET | `/providers/:id` | ✅ | – |

---

## 3. Auth

### A1. Register — `POST /auth/register`

Rate limit: **5 per IP per hour**.

Request:
```json
{
  "email": "nimal@example.com",
  "password": "secret123",
  "name": "Nimal Perera",
  "mobileNumber": "0771234567",
  "gender": "MALE"
}
```

| Field | Rules |
|---|---|
| `email` | valid email; trimmed and lower-cased by the server |
| `password` | 8–128 characters |
| `name` | **8–128 characters** (the current server rule; short names such as "Ann Lee" fail) |
| `mobileNumber` | string of 9–12 characters (the format itself is not checked) |
| `gender` | `MALE` / `FEMALE` / `OTHER` (any case) |

Response **201**:
```json
{
  "success": true,
  "data": {
    "id": "6f1c…",
    "email": "nimal@example.com",
    "name": "Nimal Perera",
    "role": "USER",
    "status": "ACTIVE",
    "activeMode": "CUSTOMER"
  }
}
```
Registering does **not** return a token. Call **Login** next, either automatically with the same credentials or by sending the user to the login screen.

Errors: `400` validation · `409` "Email is already registered" · `429` "Too many accounts created, try again later".

### A2. Login — `POST /auth/login`

Rate limit: **10 per IP per 15 minutes**.

Request:
```json
{ "email": "nimal@example.com", "password": "secret123" }
```

Response **200**:
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiJ9…",
    "user": {
      "id": "6f1c…",
      "email": "nimal@example.com",
      "role": "USER",
      "activeMode": "CUSTOMER",
      "isProvider": false
    }
  }
}
```
Store `accessToken` in secure storage (`flutter_secure_storage`). Use `isProvider` and `activeMode` to choose the first screen (see §7).

Errors: `400` validation · `401` "Invalid email or password" · `403` "Account is not active" · `429` "Too many login attempts, try again later".

---

## 4. Users

### U1. Current user — `GET /users/me`

Response **200**:
```json
{
  "success": true,
  "data": {
    "id": "6f1c…",
    "email": "nimal@example.com",
    "name": "Nimal Perera",
    "mobileNumber": "0771234567",
    "gender": "MALE",
    "role": "USER",
    "status": "ACTIVE",
    "activeMode": "CUSTOMER",
    "createdAt": "2026-11-13T05:51:06.000Z",
    "isProvider": false
  }
}
```
Call this on app start, while a token is stored, to check the session and load the profile. Errors: `401` (token invalid or expired, or account deleted) · `403` (suspended).

### U2. Switch mode — `PATCH /users/me/active-mode`

Request:
```json
{ "mode": "PROVIDER" }
```
`mode`: `CUSTOMER` or `PROVIDER` (any case).

Response **200**: the same shape as **U1**, with the new `activeMode`.

Errors: `403` "Create a provider profile before switching to provider mode" when `isProvider` is `false`.

---

## 5. Service categories

### C1. List active categories — `GET /service-categories`

Public endpoint with no pagination. Results are sorted by name.

Response **200**:
```json
{
  "success": true,
  "data": [
    { "id": "a1…", "name": "Appliance Repair", "slug": "appliance-repair", "description": null },
    { "id": "b2…", "name": "Automotive", "slug": "automotive", "description": "Vehicle repair and servicing" },
    { "id": "c3…", "name": "Plumbing", "slug": "plumbing", "description": null }
  ]
}
```
Use `id` for `categoryIds` in P2 and P4. Category IDs change from database to database, so **never hard-code them**. Load them from this endpoint.

---

## 6. Provider

All `/providers/*` endpoints require the Bearer token.

### P1. AI profile suggestions — `POST /providers/me/suggestions`

Optional helper for the "Become a provider" form. The user writes a description of their work, and the server suggests a specialization, skills and matching categories. The response is **only a suggestion** and saves nothing.

Rate limit: **30 per IP per hour**. Can take several seconds (server timeout is 12 s), so show a loader and set the client receive timeout to at least 15 s.

Request:
```json
{ "description": "I fix leaking pipes, install water heaters and repair bathroom fittings in Colombo." }
```
`description`: 20–1000 characters after trimming. Use the same text as the profile `bio`.

Response **200**:
```json
{
  "success": true,
  "data": {
    "specialization": "Residential Plumber",
    "skills": ["Pipe repair", "Water heater installation", "Bathroom fittings"],
    "suggestedCategories": [
      { "id": "c3…", "name": "Plumbing", "slug": "plumbing" }
    ]
  }
}
```
- `skills` has at most 8 items, with duplicates removed.
- `suggestedCategories` contains only real, active categories. Pre-select them in the category picker and let the user change the selection.
- When the AI response is unusable, the call still returns 200 with `""` and `[]`. Treat that as "no suggestions".

Errors: `400` validation · `429` · `502` "Could not get AI suggestions, please try again" · `503` "AI suggestions are not configured". On 502 or 503, hide the AI hint and let the user fill the form by hand. The form must never depend on this endpoint.

> ⚠️ `specialization` and `skills` are **not saved yet**. P2 and P4 do not accept them, and P3 returns `specialization: null` and `skills: []`. For now, show them only as guidance in the form.

### P2. Become a provider — `POST /providers/me` (multipart/form-data)

Creates the provider profile and NIC verification record and switches the user's `activeMode` to `PROVIDER` in one step.

**Text fields** (multipart sends every value as a string; the server converts numbers):

| Field | Required | Rules |
|---|---|---|
| `bio` | ✅ | 20–1000 characters |
| `yearsOfExperience` | ✅ | integer 0–60 |
| `hourlyRate` | ✅ | integer 1–1,000,000 (whole rupees, **no decimals**) |
| `location` | ✅ | 2–100 characters |
| `serviceCoverage` | ✅ | `ISLAND_WIDE` or `NEARBY` (upper case) |
| `nicNumber` | ✅ | Sri Lankan NIC: `123456789V` / `123456789X` (old) or 12 digits (new); lower case `v` is accepted |
| `categoryIds` | ✅ | 1–10 category UUIDs. **Send the field once per ID** (repeat the `categoryIds` key) |
| `businessName` | ❌ | 2–100 characters. **Leave the field out if it is empty**; an empty string fails validation |

**File fields:**

| Field | Required | Rules |
|---|---|---|
| `nicFront` | ✅ | 1 image, JPEG / PNG / WEBP, ≤ 5 MB |
| `nicBack` | ✅ | 1 image, JPEG / PNG / WEBP, ≤ 5 MB |

The server checks the file's **MIME type**, so set `contentType` on each `MultipartFile` (see §8). Without it, Dio may send `application/octet-stream` and the upload fails with "Only JPEG, PNG or WEBP images are allowed".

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
      "specialization": null,
      "skills": [],
      "verificationStatus": "PENDING",
      "createdAt": "2026-11-16T09:47:36.000Z",
      "updatedAt": "2026-11-16T09:47:36.000Z",
      "categories": [
        { "id": "c3…", "name": "Plumbing", "slug": "plumbing" }
      ]
    }
  }
}
```
After success, set the local user to `isProvider = true` and `activeMode = PROVIDER`, then open the provider home with a "Verification pending" banner.

Errors:
- `400` validation (see `details`) · "NIC front and back images are required" · "Only JPEG, PNG or WEBP images are allowed" · "One or more service categories are invalid or inactive"
- `409` "You already have a provider profile"
- `413` image over 5 MB. Compress images before upload with `image_picker`'s `imageQuality` / `maxWidth`.

### P3. Get my provider profile — `GET /providers/me`

Response **200**: the same object as `data.profile` in P2. NIC data is **never** returned.

Errors: `404` "Provider profile not found" (the user has not become a provider).

### P4. Update my provider profile — `PATCH /providers/me` (JSON)

Send **only the fields that changed**, with at least one field.

```json
{
  "hourlyRate": 3000,
  "serviceCoverage": "ISLAND_WIDE",
  "categoryIds": ["c3…", "a1…"],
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
| `categoryIds` | JSON array of 1–10 UUIDs. **Replaces** the whole category list |

The NIC **cannot** be changed through this endpoint.

Response **200**: the updated profile, in the same shape as P3.

Errors: `400` "Provide at least one field to update" / validation / invalid categories · `404` no profile.

---

## 6a. Browse providers (customer side)

These three endpoints return a **public profile**: no NIC data, `userId`, email or mobile number. Full field list: `API_PROVIDER_FLUTTER.md` B1–B3. Screen code (home row, browse with filters, detail): `PROVIDER_BROWSING_FLUTTER.md`.

```json
{
  "id": "3895e121-…", "providerName": "Kushan Bandara", "businessName": "Kushan Plumbing",
  "bio": "…", "specialization": "Residential Plumber", "yearsOfExperience": 5,
  "hourlyRate": 2000, "location": "Colombo", "serviceCoverage": "NEARBY", "isVerified": true,
  "categories": [{ "id": "…", "name": "Plumbing", "slug": "plumbing" }],
  "serviceTypes": [{ "id": "…", "name": "Pipe repair", "slug": "pipe_repair" }],
  "skills": [{ "id": "…", "name": "Leak detection" }]
}
```

- Lists (B1, B2) never include the logged-in user's own provider profile. B3 does, so a provider can preview themselves.
- Pending (unverified) providers are listed, because admin approval is not built yet. Use `isVerified` for a badge. Rejected providers and suspended accounts are never returned.

### B1. Random providers — `GET /providers/random`

Query: `limit` (int 1–20, default 10). Response **200**: an array of public profiles in random order (`[]` when there are none). A new random set comes back on every call.

### B2. Browse with filters — `GET /providers`

| Query | Rules |
|---|---|
| `location` | optional, 1–100 characters, case-insensitive partial match (`colombo` finds "Colombo 05") |
| `categoryId` | optional UUID from C1 |
| `minRate` / `maxRate` | optional int 0–1,000,000, `minRate` ≤ `maxRate` |
| `page` | int ≥ 1, default 1 |
| `limit` | int 1–50, default 20 |

Filters combine with AND. Empty values (`?location=`) are ignored.

Response **200**:
```json
{ "items": [ /* public profiles, newest first */ ],
  "pagination": { "page": 1, "limit": 20, "total": 42, "totalPages": 3 } }
```

Errors: `400` with `details`, e.g. `{"minRate": ["minRate cannot be greater than maxRate"]}`.

### B3. One provider — `GET /providers/:id`

Response **200**: one public profile. Errors: `400` "Invalid provider id" (not a UUID) · `404` "Provider not found".

---

## 7. App flows

### Startup
```
token in secure storage?
 ├─ no  → Login screen
 └─ yes → GET /users/me
          ├─ 200 → activeMode == PROVIDER ? Provider home : Customer home
          └─ 401/403 → clear token → Login screen
```

### Become a service provider (from the customer side)
```
1. GET /service-categories           → fill the category picker
2. User writes the description (bio)
3. (optional) POST /providers/me/suggestions { description: bio }
      → pre-select suggestedCategories, show the specialization and skills as hints
4. User fills the rest of the form and picks the NIC front and back photos
5. POST /providers/me (multipart)
      → 201: user.isProvider = true, activeMode = PROVIDER → provider home
```

### Mode switch toggle
- Show the "Switch to provider" option only when `isProvider == true`. Otherwise show "Become a service provider".
- `PATCH /users/me/active-mode`, then route to the matching home screen.

### Customer finds a provider
```
Customer home
 ├─ GET /providers/random?limit=10   → "Providers for you" row (pull-to-refresh reloads)
 ├─ "See all" → Browse screen
 │     GET /service-categories        → category filter options
 │     GET /providers?location=…&categoryId=…&minRate=…&maxRate=…&page=1
 │     scroll to the end → same query with page=2, 3… while page < totalPages
 └─ tap a card (home or browse) → GET /providers/:id → Provider detail
```
Details and widget code: `PROVIDER_BROWSING_FLUTTER.md`.

---

## 8. Dart reference code (Dio)

`pubspec.yaml`:
```yaml
dependencies:
  dio: ^5.7.0
  flutter_secure_storage: ^9.2.2
  http_parser: ^4.0.2   # MediaType for multipart
  image_picker: ^1.1.2
```

### 8.1 API client
```dart
import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class ApiConfig {
  static const baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://10.0.2.2:5001/api/v1',
  );
}

class ApiException implements Exception {
  final int? statusCode;
  final String message;
  final Map<String, List<String>> fieldErrors;
  ApiException(this.statusCode, this.message, [this.fieldErrors = const {}]);

  String? fieldError(String field) => fieldErrors[field]?.first;

  factory ApiException.fromDio(DioException e) {
    final res = e.response;
    final body = res?.data;
    if (body is Map && body['error'] is Map) {
      final err = body['error'] as Map;
      final details = <String, List<String>>{};
      if (err['details'] is Map) {
        (err['details'] as Map).forEach((k, v) {
          details[k.toString()] = (v as List).map((x) => x.toString()).toList();
        });
      }
      return ApiException(res?.statusCode, err['message']?.toString() ?? 'Request failed', details);
    }
    if (e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.receiveTimeout) {
      return ApiException(null, 'The server took too long to respond');
    }
    return ApiException(res?.statusCode, 'Could not reach the server');
  }

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({required this.onUnauthorized}) {
    dio.interceptors.add(InterceptorsWrapper(
      onRequest: (options, handler) async {
        final token = await storage.read(key: 'accessToken');
        if (token != null) options.headers['Authorization'] = 'Bearer $token';
        handler.next(options);
      },
      onError: (e, handler) async {
        final path = e.requestOptions.path;
        final isAuthCall = path.startsWith('/auth/');
        if (e.response?.statusCode == 401 && !isAuthCall) {
          await storage.delete(key: 'accessToken');
          onUnauthorized(); // navigate to login
        }
        handler.next(e);
      },
    ));
  }

  final void Function() onUnauthorized;
  final storage = const FlutterSecureStorage();
  final dio = Dio(BaseOptions(
    baseUrl: ApiConfig.baseUrl,
    connectTimeout: const Duration(seconds: 10),
    receiveTimeout: const Duration(seconds: 20), // AI suggestions can take ~12 s
    contentType: Headers.jsonContentType,
  ));

  /// Returns `data` from the envelope or throws [ApiException].
  Future<T> call<T>(Future<Response> Function() request) async {
    try {
      final res = await request();
      return (res.data as Map)['data'] as T;
    } on DioException catch (e) {
      throw ApiException.fromDio(e);
    }
  }
}
```

### 8.2 Models
```dart
class AppUser {
  final String id, email, role, activeMode;
  final String? name, mobileNumber, gender, status;
  final DateTime? createdAt;
  final bool isProvider;

  AppUser({
    required this.id, required this.email, required this.role,
    required this.activeMode, required this.isProvider,
    this.name, this.mobileNumber, this.gender, this.status, this.createdAt,
  });

  // Works for both the login `user` object and GET /users/me.
  factory AppUser.fromJson(Map<String, dynamic> j) => AppUser(
        id: j['id'], email: j['email'], role: j['role'],
        activeMode: j['activeMode'], isProvider: j['isProvider'] ?? false,
        name: j['name'], mobileNumber: j['mobileNumber'],
        gender: j['gender'], status: j['status'],
        createdAt: j['createdAt'] != null ? DateTime.parse(j['createdAt']) : null,
      );

  bool get isProviderMode => activeMode == 'PROVIDER';
}

class ServiceCategory {
  final String id, name, slug;
  final String? description;
  ServiceCategory({required this.id, required this.name, required this.slug, this.description});
  factory ServiceCategory.fromJson(Map<String, dynamic> j) =>
      ServiceCategory(id: j['id'], name: j['name'], slug: j['slug'], description: j['description']);
}

class ProfileSuggestion {
  final String specialization;
  final List<String> skills;
  final List<ServiceCategory> suggestedCategories;
  ProfileSuggestion(this.specialization, this.skills, this.suggestedCategories);
  factory ProfileSuggestion.fromJson(Map<String, dynamic> j) => ProfileSuggestion(
        j['specialization'] ?? '',
        List<String>.from(j['skills'] ?? const []),
        (j['suggestedCategories'] as List? ?? const [])
            .map((c) => ServiceCategory.fromJson(c)).toList(),
      );
  bool get isEmpty => specialization.isEmpty && skills.isEmpty && suggestedCategories.isEmpty;
}

class ProviderProfile {
  final String id, bio, location, serviceCoverage, verificationStatus;
  final String? businessName, specialization;
  final int yearsOfExperience, hourlyRate;
  final List<String> skills;
  final List<ServiceCategory> categories;
  final DateTime createdAt, updatedAt;

  ProviderProfile({
    required this.id, required this.bio, required this.location,
    required this.serviceCoverage, required this.verificationStatus,
    required this.yearsOfExperience, required this.hourlyRate,
    required this.skills, required this.categories,
    required this.createdAt, required this.updatedAt,
    this.businessName, this.specialization,
  });

  factory ProviderProfile.fromJson(Map<String, dynamic> j) => ProviderProfile(
        id: j['id'], bio: j['bio'], location: j['location'],
        serviceCoverage: j['serviceCoverage'],
        verificationStatus: j['verificationStatus'],
        yearsOfExperience: j['yearsOfExperience'], hourlyRate: j['hourlyRate'],
        // skills arrive as objects {id, name}
        skills: (j['skills'] as List? ?? const []).map((s) => s['name'] as String).toList(),
        categories: (j['categories'] as List).map((c) => ServiceCategory.fromJson(c)).toList(),
        createdAt: DateTime.parse(j['createdAt']), updatedAt: DateTime.parse(j['updatedAt']),
        businessName: j['businessName'], specialization: j['specialization'],
      );
}
```

### 8.3 Repository
```dart
import 'package:dio/dio.dart';
import 'package:http_parser/http_parser.dart';
import 'package:image_picker/image_picker.dart';

class ProHelperApi {
  ProHelperApi(this.client);
  final ApiClient client;
  Dio get _dio => client.dio;

  // ---------- Auth ----------
  Future<AppUser> register({
    required String email, required String password, required String name,
    required String mobileNumber, required String gender, // MALE | FEMALE | OTHER
  }) async {
    final data = await client.call<Map<String, dynamic>>(() => _dio.post('/auth/register', data: {
          'email': email, 'password': password, 'name': name,
          'mobileNumber': mobileNumber, 'gender': gender,
        }));
    return AppUser.fromJson(data);
  }

  Future<AppUser> login(String email, String password) async {
    final data = await client.call<Map<String, dynamic>>(
        () => _dio.post('/auth/login', data: {'email': email, 'password': password}));
    await client.storage.write(key: 'accessToken', value: data['accessToken']);
    return AppUser.fromJson(data['user']);
  }

  Future<void> logout() => client.storage.delete(key: 'accessToken');

  // ---------- Users ----------
  Future<AppUser> me() async =>
      AppUser.fromJson(await client.call<Map<String, dynamic>>(() => _dio.get('/users/me')));

  Future<AppUser> setActiveMode(String mode /* CUSTOMER | PROVIDER */) async =>
      AppUser.fromJson(await client.call<Map<String, dynamic>>(
          () => _dio.patch('/users/me/active-mode', data: {'mode': mode})));

  // ---------- Categories ----------
  Future<List<ServiceCategory>> categories() async {
    final list = await client.call<List<dynamic>>(() => _dio.get('/service-categories'));
    return list.map((c) => ServiceCategory.fromJson(c)).toList();
  }

  // ---------- Provider ----------
  Future<ProfileSuggestion> suggest(String description) async =>
      ProfileSuggestion.fromJson(await client.call<Map<String, dynamic>>(
          () => _dio.post('/providers/me/suggestions', data: {'description': description})));

  Future<ProviderProfile> becomeProvider({
    String? businessName,
    required String bio,
    required int yearsOfExperience,
    required int hourlyRate,
    required String location,
    required String serviceCoverage, // ISLAND_WIDE | NEARBY
    required String nicNumber,
    required List<String> categoryIds,
    required XFile nicFront,
    required XFile nicBack,
  }) async {
    final form = FormData();
    form.fields.addAll([
      if (businessName != null && businessName.trim().isNotEmpty)
        MapEntry('businessName', businessName.trim()),
      MapEntry('bio', bio),
      MapEntry('yearsOfExperience', '$yearsOfExperience'),
      MapEntry('hourlyRate', '$hourlyRate'),
      MapEntry('location', location),
      MapEntry('serviceCoverage', serviceCoverage),
      MapEntry('nicNumber', nicNumber),
      // Repeat the key once per id.
      for (final id in categoryIds) MapEntry('categoryIds', id),
    ]);
    form.files.addAll([
      MapEntry('nicFront', await _image(nicFront)),
      MapEntry('nicBack', await _image(nicBack)),
    ]);

    final data = await client.call<Map<String, dynamic>>(
        () => _dio.post('/providers/me', data: form)); // Dio sets the multipart content type
    return ProviderProfile.fromJson(data['profile']);
  }

  Future<ProviderProfile> myProviderProfile() async => ProviderProfile.fromJson(
      await client.call<Map<String, dynamic>>(() => _dio.get('/providers/me')));

  /// Pass only changed fields. Use `{'businessName': null}` to clear the business name.
  Future<ProviderProfile> updateProviderProfile(Map<String, dynamic> changes) async =>
      ProviderProfile.fromJson(await client.call<Map<String, dynamic>>(
          () => _dio.patch('/providers/me', data: changes)));

  // ---------- Browse providers (customer side) ----------
  // PublicProvider / ProviderPage models: PROVIDER_BROWSING_FLUTTER.md §3.
  Future<List<PublicProvider>> randomProviders({int limit = 10}) async {
    final list = await client.call<List<dynamic>>(
        () => _dio.get('/providers/random', queryParameters: {'limit': limit}));
    return list.map((p) => PublicProvider.fromJson(p)).toList();
  }

  Future<ProviderPage> searchProviders({
    String? location, String? categoryId, int? minRate, int? maxRate,
    int page = 1, int limit = 20,
  }) async {
    final data = await client.call<Map<String, dynamic>>(() => _dio.get('/providers', queryParameters: {
          if (location != null && location.trim().isNotEmpty) 'location': location.trim(),
          if (categoryId != null) 'categoryId': categoryId,
          if (minRate != null) 'minRate': minRate,
          if (maxRate != null) 'maxRate': maxRate,
          'page': page,
          'limit': limit,
        }));
    return ProviderPage.fromJson(data);
  }

  Future<PublicProvider> provider(String id) async => PublicProvider.fromJson(
      await client.call<Map<String, dynamic>>(() => _dio.get('/providers/$id')));

  Future<MultipartFile> _image(XFile file) async {
    final ext = file.name.split('.').last.toLowerCase();
    final subtype = switch (ext) { 'png' => 'png', 'webp' => 'webp', _ => 'jpeg' };
    return MultipartFile.fromBytes(
      await file.readAsBytes(),
      filename: file.name,
      contentType: MediaType('image', subtype), // server checks this
    );
  }
}
```

Pick NIC images at a size the server accepts:
```dart
final img = await ImagePicker().pickImage(
  source: ImageSource.camera, imageQuality: 80, maxWidth: 1600,
);
```

---

## 9. Client-side validation (match the server)

Checking these rules before sending saves round trips. The server remains the source of truth.

```dart
final emailRe = RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$');
final nicRe   = RegExp(r'^([0-9]{9}[VvXx]|[0-9]{12})$');

String? vPassword(String v) => v.length < 8 || v.length > 128 ? 'Password must be 8–128 characters' : null;
String? vName(String v)     => v.trim().length < 8 ? 'Name must be at least 8 characters' : null;
String? vMobile(String v)   => v.length < 9 || v.length > 12 ? 'Enter a valid mobile number' : null;
String? vBio(String v)      => v.trim().length < 20 || v.trim().length > 1000 ? 'Describe your work in 20–1000 characters' : null;
String? vNic(String v)      => nicRe.hasMatch(v.trim()) ? null : 'Invalid NIC number';
String? vYears(int v)       => v < 0 || v > 60 ? 'Years must be 0–60' : null;
String? vRate(int v)        => v < 1 || v > 1000000 ? 'Enter a valid hourly rate' : null;
String? vLocation(String v) => v.trim().length < 2 || v.trim().length > 100 ? 'Enter your location' : null;
// categoryIds: 1–10 selected · images: jpeg/png/webp, ≤ 5 MB
```

---

## 10. Known limitations (as of this version)

- **No refresh token.** The access token expires after 15 minutes, and the user has to log in again.
- **AI `specialization` and `skills` are not saved.** They are suggestions only (see P1).
- **Uploaded images are not served.** The server stores NIC images privately and has no endpoint to download them. No work-sample or portfolio endpoints exist yet.
- **`verificationStatus` stays `PENDING`.** The admin approval API is not built yet, so B1–B3 also list pending providers (with `isVerified: false`).
- **Browse is a plain filter.** No ranking, ratings, distance search or "request a quote" yet.
- **No logout endpoint.** Logging out means deleting the token on the device.
- **No CORS configuration.** This does not affect the mobile app, but Flutter **web** builds will be blocked.
