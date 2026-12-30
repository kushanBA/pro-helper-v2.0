# Provider Browsing — Flutter Implementation Guide

How to build the customer-side provider screens in the Flutter app. Endpoint reference: `API_PROVIDER_FLUTTER.md` (B1–B3). Base client: `API_FLUTTER.md` §8.1.

---

## 1. Overview

This feature lets customers find service providers in three screens: a random selection on the home screen, a browse screen with filters, and a provider detail screen. The server side is finished and tested. This guide covers the Flutter side only.

| Screen | Endpoint | Returns |
|---|---|---|
| Home: "Providers for you" section | `GET /providers/random?limit=10` | A list of providers in random order |
| Browse with filters | `GET /providers?location=&categoryId=&minRate=&maxRate=&page=&limit=` | One page of providers + pagination info |
| Provider detail | `GET /providers/:id` | One provider |
| Category filter options | `GET /service-categories` (already exists) | Categories with their service types |

All three provider endpoints return the same **public profile** object. Tapping any provider card, on the home screen or in browse results, opens the detail screen with that provider's `id`.

```
Customer home ──"See all"──▶ Browse (filters) ──tap card──▶ Provider detail
      └──────────────────tap card───────────────────────────▲
```

---

## 2. Before you start

Reuse the existing `ApiClient` and `ApiException` from `API_FLUTTER.md` §8.1. They already add the token, read the response envelope and send the user to Login on a 401.

| Item | Value |
|---|---|
| Base URL | `http://10.0.2.2:5001/api/v1` (Android emulator) · `http://localhost:5001/api/v1` (iOS simulator) |
| Auth | `Authorization: Bearer <token>` on all three endpoints. Without it the server returns 401 |
| Success envelope | `{ "success": true, "data": … }`. `client.call<T>()` returns `data` |
| Error envelope | `{ "success": false, "error": { "message": "…", "details": { "field": ["…"] } } }`. `client.call` throws `ApiException` with `statusCode`, `message` and `fieldErrors` |
| Packages | `dio` and `flutter_secure_storage` only, both already in `pubspec.yaml` |

The code in this guide uses plain `StatefulWidget` and `setState`, so it fits any state management. If the app uses Riverpod or Bloc, move the loading logic into a notifier or bloc and keep the widgets the same.

The code calls the API class `ProviderApi` (as in `API_PROVIDER_FLUTTER.md` §6.2). If your app uses the single `ProHelperApi` class from `API_FLUTTER.md` §8.3, add the methods there and rename the type in the widgets.

Suggested files:

```
lib/features/providers/
  data/public_provider.dart      // PublicProvider, ProviderPage, formatRate
  data/provider_api.dart         // add 3 methods to the existing ProviderApi
  ui/provider_card.dart          // shared card
  ui/home_providers_section.dart // home screen section
  ui/browse_providers_screen.dart
  ui/provider_detail_screen.dart
```

---

## 3. Data model

Every provider endpoint returns this object. It never contains NIC data, email, mobile number or `userId`.

```json
{
  "id": "3895e121-ff9c-4330-8dbd-6ecc69b51abc",
  "providerName": "Kushan Bandara",
  "businessName": "Kushan Plumbing",
  "bio": "I fix pipelines and drainage systems of offices and houses",
  "specialization": "Residential Plumber",
  "yearsOfExperience": 5,
  "hourlyRate": 2000,
  "location": "Colombo",
  "serviceCoverage": "NEARBY",
  "isVerified": true,
  "categories":   [{ "id": "…", "name": "Plumbing", "slug": "plumbing" }],
  "serviceTypes": [{ "id": "…", "name": "Pipe repair", "slug": "pipe_repair" }],
  "skills":       [{ "id": "…", "name": "Leak detection" }]
}
```

| Field | Type | Notes |
|---|---|---|
| `businessName` | string or null | Optional. Use it as the card title when set |
| `providerName` | string | The account name. The card title when `businessName` is null |
| `specialization` | string or null | Short label such as "Residential Plumber" |
| `hourlyRate` | int | Whole rupees. Show as `Rs 2,000 / hr` |
| `serviceCoverage` | `ISLAND_WIDE` or `NEARBY` | Show "Island-wide" or "Near {location}" |
| `isVerified` | bool | `true` only after admin approval. Show a "Verified" badge |
| `skills` | list of `{id, name}` | Top 3 only. **Objects, not strings** |

Add these models to `data/public_provider.dart`. `ServiceCategory`, `ServiceTypeTag` and `ServiceCoverage` already exist in `API_PROVIDER_FLUTTER.md` §6.1.

```dart
/// A provider as customers see it (all three endpoints).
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

  /// Card title: the business name if set, otherwise the person's name.
  String get displayName =>
      (businessName?.isNotEmpty ?? false) ? businessName! : providerName;

  String get coverageLabel => serviceCoverage == ServiceCoverage.ISLAND_WIDE
      ? 'Island-wide'
      : 'Near $location';

  factory PublicProvider.fromJson(Map<String, dynamic> j) => PublicProvider(
        id: j['id'],
        providerName: j['providerName'],
        bio: j['bio'],
        location: j['location'],
        businessName: j['businessName'],
        specialization: j['specialization'],
        yearsOfExperience: j['yearsOfExperience'],
        hourlyRate: j['hourlyRate'],
        serviceCoverage: ServiceCoverage.values.byName(j['serviceCoverage']),
        isVerified: j['isVerified'] == true,
        // skills are objects {id, name}: take the name
        skills: (j['skills'] as List? ?? const [])
            .map((s) => s['name'] as String)
            .toList(),
        categories: (j['categories'] as List? ?? const [])
            .map((c) => ServiceCategory.fromJson(c))
            .toList(),
        serviceTypes: (j['serviceTypes'] as List? ?? const [])
            .map((t) => ServiceTypeTag.fromJson(t))
            .toList(),
      );
}

/// One page of browse results.
class ProviderPage {
  final List<PublicProvider> items;
  final int page, totalPages, total;
  ProviderPage({
    required this.items, required this.page,
    required this.totalPages, required this.total,
  });

  bool get hasMore => page < totalPages;

  factory ProviderPage.fromJson(Map<String, dynamic> j) => ProviderPage(
        items: (j['items'] as List)
            .map((p) => PublicProvider.fromJson(p))
            .toList(),
        page: j['pagination']['page'],
        totalPages: j['pagination']['totalPages'],
        total: j['pagination']['total'],
      );
}

/// Rs 2,000 / hr
String formatRate(int rupees) {
  final s = rupees.toString().replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => ',');
  return 'Rs $s / hr';
}
```

---

## 4. API layer

Add three methods to the existing `ProviderApi` class. They use `client.call<T>()`, so errors arrive as `ApiException`.

```dart
/// Home screen: random providers. limit 1–20.
Future<List<PublicProvider>> randomProviders({int limit = 10}) async {
  final list = await client.call<List<dynamic>>(
    () => _dio.get('/providers/random', queryParameters: {'limit': limit}),
  );
  return list.map((p) => PublicProvider.fromJson(p)).toList();
}

/// Browse with filters. Pass null to skip a filter.
Future<ProviderPage> searchProviders({
  String? location,
  String? categoryId,
  int? minRate,
  int? maxRate,
  int page = 1,
  int limit = 20,
}) async {
  final data = await client.call<Map<String, dynamic>>(
    () => _dio.get('/providers', queryParameters: {
      if (location != null && location.trim().isNotEmpty)
        'location': location.trim(),
      if (categoryId != null) 'categoryId': categoryId,
      if (minRate != null) 'minRate': minRate,
      if (maxRate != null) 'maxRate': maxRate,
      'page': page,
      'limit': limit,
    }),
  );
  return ProviderPage.fromJson(data);
}

/// One provider. Throws ApiException(404) if not found or hidden.
Future<PublicProvider> provider(String id) async => PublicProvider.fromJson(
      await client.call<Map<String, dynamic>>(() => _dio.get('/providers/$id')),
    );
```

Query rules the server enforces. A value outside these returns 400 with `details` for that field.

| Param | Rules | Default |
|---|---|---|
| `limit` (random) | int 1–20 | 10 |
| `location` | 1–100 characters, case-insensitive partial match | none |
| `categoryId` | UUID from `GET /service-categories` | none |
| `minRate`, `maxRate` | int 0–1,000,000, and `minRate` ≤ `maxRate` | none |
| `page` | int ≥ 1 | 1 |
| `limit` (browse) | int 1–50 | 20 |

---

## 5. Screen 1: Home screen section

The home screen shows a horizontal row of 10 random provider cards under a "Providers for you" heading, with a "See all" link to the browse screen. Each call returns a new random set, so pull-to-refresh on the home screen should reload it.

Build one card widget and reuse it on the home row and in browse results.

| Card element | Source |
|---|---|
| Title | `displayName` |
| Subtitle | `specialization`, else the first category name |
| Verified badge | shown when `isVerified` is true |
| Price | `formatRate(hourlyRate)` |
| Location line | `coverageLabel` |
| Experience | `"$yearsOfExperience yrs exp"` |
| Chips | up to 3 `skills` |

```dart
class ProviderCard extends StatelessWidget {
  const ProviderCard({super.key, required this.provider, required this.onTap, this.width});
  final PublicProvider provider;
  final VoidCallback onTap;
  final double? width; // fixed width in the home row, null in lists

  @override
  Widget build(BuildContext context) {
    final p = provider;
    final t = Theme.of(context).textTheme;
    final subtitle = p.specialization?.isNotEmpty == true
        ? p.specialization!
        : (p.categories.isNotEmpty ? p.categories.first.name : '');
    return SizedBox(
      width: width,
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  CircleAvatar(child: Text(p.displayName.characters.first.toUpperCase())),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(p.displayName,
                        style: t.titleMedium, maxLines: 1, overflow: TextOverflow.ellipsis),
                  ),
                  if (p.isVerified) const Icon(Icons.verified, size: 18, color: Colors.blue),
                ]),
                if (subtitle.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(subtitle, style: t.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis),
                ],
                const SizedBox(height: 8),
                Text(formatRate(p.hourlyRate), style: t.titleSmall),
                Text('${p.coverageLabel} · ${p.yearsOfExperience} yrs exp',
                    style: t.bodySmall, maxLines: 1, overflow: TextOverflow.ellipsis),
                if (p.skills.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 4,
                    runSpacing: 4,
                    children: [
                      for (final s in p.skills)
                        Chip(label: Text(s), visualDensity: VisualDensity.compact),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
```

The home section handles four states: loading, error, empty and loaded.

```dart
class HomeProvidersSection extends StatefulWidget {
  const HomeProvidersSection({super.key, required this.api});
  final ProviderApi api;

  @override
  State<HomeProvidersSection> createState() => HomeProvidersSectionState();
}

class HomeProvidersSectionState extends State<HomeProvidersSection> {
  late Future<List<PublicProvider>> _future = widget.api.randomProviders();

  /// Call from the home screen's RefreshIndicator via a GlobalKey.
  Future<void> reload() async {
    setState(() => _future = widget.api.randomProviders());
    await _future.catchError((_) => <PublicProvider>[]);
  }

  void _open(PublicProvider p) => Navigator.push(context,
      MaterialPageRoute(builder: (_) => ProviderDetailScreen(api: widget.api, providerId: p.id, initial: p)));

  @override
  Widget build(BuildContext context) {
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Row(children: [
          Text('Providers for you', style: Theme.of(context).textTheme.titleLarge),
          const Spacer(),
          TextButton(
            onPressed: () => Navigator.push(context,
                MaterialPageRoute(builder: (_) => BrowseProvidersScreen(api: widget.api))),
            child: const Text('See all'),
          ),
        ]),
      ),
      SizedBox(
        height: 210,
        child: FutureBuilder<List<PublicProvider>>(
          future: _future,
          builder: (context, snap) {
            if (snap.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            if (snap.hasError) {
              return Center(
                child: TextButton.icon(
                  onPressed: reload,
                  icon: const Icon(Icons.refresh),
                  label: Text('${snap.error} · Retry'),
                ),
              );
            }
            final list = snap.data!;
            if (list.isEmpty) {
              return const Center(child: Text('No providers yet'));
            }
            return ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              itemCount: list.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, i) =>
                  ProviderCard(provider: list[i], width: 260, onTap: () => _open(list[i])),
            );
          },
        ),
      ),
    ]);
  }
}
```

Show this section only in **customer mode** (`activeMode == CUSTOMER`). The server already leaves the user's own provider profile out of this list.

---

## 6. Screen 2: Browse with filters

The browse screen has a location search field at the top, a filter button that opens a bottom sheet for category and hourly rate, and an infinite-scroll list of cards. Any filter change starts again from page 1.

| Filter | Control | Sent as |
|---|---|---|
| Location | Search field, 400 ms debounce | `location` |
| Category | Dropdown filled from `GET /service-categories`, with an "All" option | `categoryId` (null for All) |
| Hourly rate | Two number fields: Min and Max (Rs) | `minRate`, `maxRate` |

Check `min ≤ max` in the bottom sheet before applying, so the user never sees the server's 400. Show the active filter count on the filter button, such as "Filters (2)".

Imports these widgets need: `dart:async` (for `Timer`) and `package:flutter/services.dart` (for `FilteringTextInputFormatter`).

```dart
class ProviderFilters {
  final String? location, categoryId;
  final int? minRate, maxRate;
  const ProviderFilters({this.location, this.categoryId, this.minRate, this.maxRate});

  int get activeCount =>
      [categoryId, minRate, maxRate].where((v) => v != null).length;
}

class BrowseProvidersScreen extends StatefulWidget {
  const BrowseProvidersScreen({super.key, required this.api, this.initialCategoryId});
  final ProviderApi api;
  final String? initialCategoryId; // e.g. opened from a category tile on home

  @override
  State<BrowseProvidersScreen> createState() => _BrowseProvidersScreenState();
}

class _BrowseProvidersScreenState extends State<BrowseProvidersScreen> {
  late ProviderFilters _filters = ProviderFilters(categoryId: widget.initialCategoryId);
  final _items = <PublicProvider>[];
  final _scroll = ScrollController();
  Timer? _debounce;
  int _page = 0, _total = 0;
  bool _hasMore = true, _loading = false;
  String? _error;
  int _requestId = 0; // drops responses from older filter values

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels > _scroll.position.maxScrollExtent - 300) _loadMore();
    });
    _reset();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _scroll.dispose();
    super.dispose();
  }

  void _reset() {
    _requestId++;
    setState(() {
      _items.clear();
      _page = 0;
      _total = 0;
      _hasMore = true;
      _loading = false;
      _error = null;
    });
    _loadMore();
  }

  Future<void> _loadMore() async {
    if (_loading || !_hasMore) return;
    final id = _requestId;
    setState(() { _loading = true; _error = null; });
    try {
      final res = await widget.api.searchProviders(
        location: _filters.location,
        categoryId: _filters.categoryId,
        minRate: _filters.minRate,
        maxRate: _filters.maxRate,
        page: _page + 1,
      );
      if (!mounted || id != _requestId) return; // filters changed meanwhile
      setState(() {
        _items.addAll(res.items);
        _page = res.page;
        _total = res.total;
        _hasMore = res.hasMore;
      });
    } on ApiException catch (e) {
      if (!mounted || id != _requestId) return;
      setState(() => _error = e.message);
    } finally {
      if (mounted && id == _requestId) setState(() => _loading = false);
    }
  }

  void _onLocationChanged(String text) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 400), () {
      _filters = ProviderFilters(
        location: text.trim().isEmpty ? null : text.trim(),
        categoryId: _filters.categoryId,
        minRate: _filters.minRate,
        maxRate: _filters.maxRate,
      );
      _reset();
    });
  }

  Future<void> _openFilters() async {
    final result = await showModalBottomSheet<ProviderFilters>(
      context: context,
      isScrollControlled: true,
      builder: (_) => FilterSheet(api: widget.api, initial: _filters),
    );
    if (result != null) {
      _filters = result;
      _reset();
    }
  }

  @override
  Widget build(BuildContext context) {
    final count = _filters.activeCount;
    return Scaffold(
      appBar: AppBar(title: const Text('Find a provider')),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: Row(children: [
            Expanded(
              child: TextField(
                decoration: const InputDecoration(
                  prefixIcon: Icon(Icons.location_on_outlined),
                  hintText: 'Search by location, e.g. Colombo',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                onChanged: _onLocationChanged,
              ),
            ),
            const SizedBox(width: 8),
            OutlinedButton.icon(
              onPressed: _openFilters,
              icon: const Icon(Icons.tune),
              label: Text(count == 0 ? 'Filters' : 'Filters ($count)'),
            ),
          ]),
        ),
        if (_page > 0)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('$_total providers found', style: Theme.of(context).textTheme.bodySmall),
            ),
          ),
        Expanded(child: _buildList()),
      ]),
    );
  }

  Widget _buildList() {
    if (_items.isEmpty && _loading) return const Center(child: CircularProgressIndicator());
    if (_items.isEmpty && _error != null) {
      return Center(child: TextButton(onPressed: _reset, child: Text('$_error · Retry')));
    }
    if (_items.isEmpty) {
      return const Center(child: Text('No providers match these filters'));
    }
    return RefreshIndicator(
      onRefresh: () async => _reset(),
      child: ListView.builder(
        controller: _scroll,
        padding: const EdgeInsets.all(16),
        itemCount: _items.length + (_hasMore || _error != null ? 1 : 0),
        itemBuilder: (_, i) {
          if (i == _items.length) {
            // footer: spinner while loading, retry on a failed page
            return Padding(
              padding: const EdgeInsets.all(16),
              child: Center(
                child: _error != null
                    ? TextButton(onPressed: _loadMore, child: const Text('Retry'))
                    : const CircularProgressIndicator(),
              ),
            );
          }
          final p = _items[i];
          return ProviderCard(
            provider: p,
            onTap: () => Navigator.push(context, MaterialPageRoute(
                builder: (_) => ProviderDetailScreen(api: widget.api, providerId: p.id, initial: p))),
          );
        },
      ),
    );
  }
}
```

The filter bottom sheet loads categories once and returns the chosen filters with `Navigator.pop`.

```dart
class FilterSheet extends StatefulWidget {
  const FilterSheet({super.key, required this.api, required this.initial});
  final ProviderApi api;
  final ProviderFilters initial;

  @override
  State<FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<FilterSheet> {
  late final Future<List<ServiceCategory>> _categories = widget.api.categories();
  late String? _categoryId = widget.initial.categoryId;
  late final _min = TextEditingController(text: widget.initial.minRate?.toString() ?? '');
  late final _max = TextEditingController(text: widget.initial.maxRate?.toString() ?? '');
  String? _rateError;

  void _apply() {
    final min = int.tryParse(_min.text.trim());
    final max = int.tryParse(_max.text.trim());
    if (min != null && max != null && min > max) {
      setState(() => _rateError = 'Min cannot be more than max');
      return;
    }
    Navigator.pop(context, ProviderFilters(
      location: widget.initial.location,
      categoryId: _categoryId,
      minRate: min,
      maxRate: max,
    ));
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(context).viewInsets.bottom + 16),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Filters', style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 16),
        FutureBuilder<List<ServiceCategory>>(
          future: _categories,
          builder: (context, snap) {
            final cats = snap.data ?? const <ServiceCategory>[];
            return DropdownButtonFormField<String?>(
              value: _categoryId,
              decoration: const InputDecoration(labelText: 'Category', border: OutlineInputBorder()),
              items: [
                const DropdownMenuItem(value: null, child: Text('All categories')),
                for (final c in cats) DropdownMenuItem(value: c.id, child: Text(c.name)),
              ],
              onChanged: (v) => setState(() => _categoryId = v),
            );
          },
        ),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(
            child: TextField(
              controller: _min,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Min Rs / hr', border: OutlineInputBorder()),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: TextField(
              controller: _max,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Max Rs / hr', border: OutlineInputBorder()),
            ),
          ),
        ]),
        if (_rateError != null)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(_rateError!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ),
        const SizedBox(height: 16),
        Row(children: [
          TextButton(
            onPressed: () => Navigator.pop(context, ProviderFilters(location: widget.initial.location)),
            child: const Text('Clear all'),
          ),
          const Spacer(),
          FilledButton(onPressed: _apply, child: const Text('Apply')),
        ]),
      ]),
    );
  }
}
```

---

## 7. Screen 3: Provider detail

The detail screen shows the card's data immediately, then loads the latest version with `GET /providers/:id`. Pass the tapped provider as `initial` so the screen is never blank. It can also open from just an id, such as a notification or a deep link.

Layout, top to bottom:

1. Header: avatar, `displayName`, Verified badge, `specialization`; `providerName` under it when a business name is shown
2. Key facts row: `formatRate(hourlyRate)` · `yearsOfExperience` yrs · `coverageLabel`
3. About: `bio`
4. Categories: chips
5. Services: `serviceTypes` as chips
6. Skills: chips
7. Bottom button: "Request a quote", disabled with a "Coming soon" note until quotations are built

```dart
class ProviderDetailScreen extends StatefulWidget {
  const ProviderDetailScreen({super.key, required this.api, required this.providerId, this.initial});
  final ProviderApi api;
  final String providerId;
  final PublicProvider? initial; // from the card, shown while loading

  @override
  State<ProviderDetailScreen> createState() => _ProviderDetailScreenState();
}

class _ProviderDetailScreenState extends State<ProviderDetailScreen> {
  late PublicProvider? _provider = widget.initial;
  String? _error;
  bool _notFound = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final p = await widget.api.provider(widget.providerId);
      if (mounted) setState(() => _provider = p);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        if (e.statusCode == 404) _notFound = true;
        _error = e.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_notFound) {
      return Scaffold(
        appBar: AppBar(),
        body: const Center(child: Text('This provider is no longer available')),
      );
    }
    final p = _provider;
    if (p == null) {
      return Scaffold(
        appBar: AppBar(),
        body: Center(
          child: _error == null
              ? const CircularProgressIndicator()
              : TextButton(onPressed: _load, child: Text('$_error · Retry')),
        ),
      );
    }
    final t = Theme.of(context).textTheme;
    Widget chips(String title, List<String> values) => values.isEmpty
        ? const SizedBox.shrink()
        : Padding(
            padding: const EdgeInsets.only(top: 20),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: t.titleMedium),
              const SizedBox(height: 8),
              Wrap(spacing: 6, runSpacing: 6, children: [for (final v in values) Chip(label: Text(v))]),
            ]),
          );

    return Scaffold(
      appBar: AppBar(title: Text(p.displayName)),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Row(children: [
            CircleAvatar(radius: 32, child: Text(p.displayName.characters.first.toUpperCase(), style: t.headlineSmall)),
            const SizedBox(width: 16),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Flexible(child: Text(p.displayName, style: t.titleLarge)),
                  if (p.isVerified) ...[
                    const SizedBox(width: 6),
                    const Icon(Icons.verified, size: 20, color: Colors.blue),
                  ],
                ]),
                if (p.specialization?.isNotEmpty == true) Text(p.specialization!, style: t.bodyMedium),
                if (p.displayName != p.providerName) Text(p.providerName, style: t.bodySmall),
              ]),
            ),
          ]),
          const SizedBox(height: 16),
          Wrap(spacing: 16, runSpacing: 8, children: [
            _Fact(icon: Icons.payments_outlined, text: formatRate(p.hourlyRate)),
            _Fact(icon: Icons.work_history_outlined, text: '${p.yearsOfExperience} yrs experience'),
            _Fact(icon: Icons.location_on_outlined, text: p.coverageLabel),
          ]),
          const SizedBox(height: 20),
          Text('About', style: t.titleMedium),
          const SizedBox(height: 8),
          Text(p.bio),
          chips('Categories', p.categories.map((c) => c.name).toList()),
          chips('Services', p.serviceTypes.map((s) => s.name).toList()),
          chips('Skills', p.skills),
          const SizedBox(height: 80), // room above the bottom button
        ]),
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: FilledButton(
            onPressed: null, // enable when quotations exist
            child: const Text('Request a quote (coming soon)'),
          ),
        ),
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.icon, required this.text});
  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 18),
        const SizedBox(width: 4),
        Text(text),
      ]);
}
```

If the refresh fails but `initial` data exists, the screen keeps showing it. No error screen is needed in that case.

---

## 8. Edge cases and errors

| Situation | What the server does | What the app does |
|---|---|---|
| Token missing or expired (15 min, no refresh token) | 401 | `ApiClient` clears the token and goes to Login. Nothing extra needed |
| Account suspended | 403 "Account is not active" | Show the message and log out |
| `minRate` > `maxRate`, bad `categoryId`, `limit` out of range | 400 with `details` per field | Prevent it in the UI. If it still happens, show `e.message` |
| Provider rejected or account suspended after the list loaded | 404 "Provider not found" on detail | Show "This provider is no longer available" |
| No providers at all, or none match | 200 with `[]` / `items: []` | Empty state text, not an error |
| Network down or server off | Dio error | `ApiException(null, 'Could not reach the server')` → Retry button |

Things that are easy to get wrong:

- **`skills` are objects** `{id, name}`, not strings. `List<String>.from(j['skills'])` crashes. The existing `ProviderProfile.fromJson` for `GET /providers/me` has this bug too, so fix it there as well.
- **The user's own profile never appears** in the home row or browse results, even if they are a provider. This is intended: test with a second account to see your own card.
- **Unverified providers are listed.** Admin approval isn't built yet, so most providers have `isVerified: false`. Don't hide them in the app; just leave out the badge.
- **Random means random.** Two calls to `/providers/random` return different sets. Cache the result in the section's state and only reload on pull-to-refresh, or the row reshuffles every time the home screen rebuilds.
- **Location is free text.** The server matches part of the word, ignoring case, so "colo" finds "Colombo 05". It does not include island-wide providers based elsewhere.
- **Route conflicts don't affect the app:** `/providers/me`, `/providers/random` and `/providers/<uuid>` are all separate paths.
- **Not available yet:** provider photos and work samples, ratings, distance-based search and requesting a quote. Leave space in the card design for a rating later.

---

## 9. Testing checklist

Set up first: at least 5 provider accounts with different locations, categories and hourly rates, plus one customer-only account to browse with. One provider alone can't show randomness or pagination.

- [ ] Home row loads 10 cards (or fewer if there are fewer providers)
- [ ] Pull-to-refresh on home shows a different random order
- [ ] Logged in as a provider, your own card is not in the home row or browse results
- [ ] Card shows business name when set, otherwise the person's name
- [ ] Verified badge appears only for approved providers
- [ ] Rate shows as `Rs 2,000 / hr`
- [ ] Location search "colo" finds "Colombo"; typing fast sends one request after 400 ms
- [ ] Category filter shows only providers in that category; "All categories" clears it
- [ ] Min/max rate filters work alone and together; min > max shows the inline error and sends nothing
- [ ] Filter button shows the active count; "Clear all" resets category and rates
- [ ] With browse `limit` set to 2, scrolling loads page 2, 3… and stops at the last page
- [ ] Changing a filter while a page is loading never mixes old and new results
- [ ] No matches shows "No providers match these filters"
- [ ] Tapping a card opens detail instantly with the card data, then refreshes
- [ ] Detail for a provider who became hidden shows "This provider is no longer available"
- [ ] Server stopped: each screen shows a Retry that works once the server is back
- [ ] Waiting more than 15 minutes, then scrolling, sends the user to Login
