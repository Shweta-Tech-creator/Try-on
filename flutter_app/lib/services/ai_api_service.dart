import 'dart:convert';
import 'package:http/http.dart' as http;
import '../models/studio_state.dart';

class AiApiException implements Exception {
  AiApiException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  @override
  String toString() => message;
}

class AiGenerationOutput {
  const AiGenerationOutput({
    required this.dataUrl,
    this.maskedDataUrl = '',
    this.mimeType = 'image/png',
    this.text = '',
  });

  final String dataUrl;
  final String maskedDataUrl;
  final String mimeType;
  final String text;
}

/// REST client connecting the Flutter app to `server.py` (`/api/ai-status`,
/// `/api/idm-sample`, `/api/ai-tryon`) plus direct Gemini/OpenAI calls when a
/// client API key is supplied.
class AiApiService {
  AiApiService({http.Client? client}) : _client = client ?? http.Client();

  final http.Client _client;

  Future<ServerAiStatus> checkServerHealth(String serverBaseUrl) async {
    final base = normalizeServerUrl(serverBaseUrl);
    try {
      final res = await _client
          .get(Uri.parse('$base/api/ai-status'))
          .timeout(const Duration(seconds: 5));
      if (res.statusCode < 200 || res.statusCode >= 300) {
        return ServerAiStatus(
          reachable: false,
          checkedAt: DateTime.now(),
          errorMessage: 'HTTP ${res.statusCode} from $base/api/ai-status',
        );
      }
      final body = jsonDecode(res.body) as Map<String, dynamic>;
      return ServerAiStatus(
        reachable: true,
        gemini: body['gemini'] == true,
        openai: body['openai'] == true,
        hf: body['hf'] == true,
        replicate: body['replicate'] == true,
        custom: body['custom'] == true,
        checkedAt: DateTime.now(),
      );
    } catch (e) {
      return ServerAiStatus(
        reachable: false,
        checkedAt: DateTime.now(),
        errorMessage: 'Cannot reach $base ($e)',
      );
    }
  }

  Future<String> fetchIdmSample(String serverBaseUrl, String sampleFilename) async {
    final base = normalizeServerUrl(serverBaseUrl);
    final uri = Uri.parse('$base/api/idm-sample').replace(
      queryParameters: {'file': sampleFilename},
    );
    final res = await _client.get(uri).timeout(const Duration(seconds: 25));
    final body = _safeDecodeJson(res.body);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw AiApiException(
        body['error']?.toString() ?? 'Failed to fetch sample $sampleFilename (HTTP ${res.statusCode})',
        statusCode: res.statusCode,
      );
    }
    final dataUrl = body['dataUrl']?.toString() ?? '';
    if (dataUrl.isEmpty) {
      throw AiApiException('Sample response did not contain image data.');
    }
    return dataUrl;
  }

  Future<AiGenerationOutput> generateSingleTryOn({
    required String serverBaseUrl,
    required String provider,
    required String prompt,
    String model = '',
    String apiKey = '',
    String customEndpoint = '',
    String garmentDes = '',
    bool useAutoMask = true,
    bool autoCrop = false,
    int steps = 30,
    int seed = 42,
    String poseId = 'front_standing',
    String poseName = 'Front Standing',
    String category = 'tshirt',
    UploadKind uploadKind = UploadKind.clothing,
    String size = '1024x1536',
    String garmentImageDataUrl = '',
    String modelImageDataUrl = '',
    String backgroundImageDataUrl = '',
    String poseGuideDataUrl = '',
    String maskImageDataUrl = '',
  }) async {
    final cleanKey = apiKey.trim();
    if (provider == 'gemini' && cleanKey.isNotEmpty) {
      return _callGeminiDirect(
        apiKey: cleanKey,
        model: model.isNotEmpty ? model : 'gemini-2.5-flash-image',
        prompt: prompt,
        uploadKind: uploadKind,
        garmentImageDataUrl: garmentImageDataUrl,
        modelImageDataUrl: modelImageDataUrl,
        backgroundImageDataUrl: backgroundImageDataUrl,
        poseGuideDataUrl: poseGuideDataUrl,
      );
    }

    if (provider == 'openai' && cleanKey.isNotEmpty) {
      return _callOpenAiDirect(
        apiKey: cleanKey,
        model: model.isNotEmpty ? model : 'gpt-image-2.6-sunburst',
        prompt: prompt,
        size: size,
        garmentImageDataUrl: garmentImageDataUrl,
        modelImageDataUrl: modelImageDataUrl,
        backgroundImageDataUrl: backgroundImageDataUrl,
        poseGuideDataUrl: poseGuideDataUrl,
      );
    }

    final base = normalizeServerUrl(serverBaseUrl);
    final endpoint = provider == 'custom'
        ? customEndpoint.trim()
        : '$base/api/ai-tryon';
    if (endpoint.isEmpty) {
      throw AiApiException('Custom AI endpoint URL is required.');
    }

    final headers = <String, String>{
      'Content-Type': 'application/json',
      if (cleanKey.isNotEmpty) 'Authorization': 'Bearer $cleanKey',
    };

    final payload = <String, dynamic>{
      'provider': provider,
      'model': model,
      if (cleanKey.isNotEmpty) 'apiKey': cleanKey,
      if (garmentDes.isNotEmpty) 'garmentDes': garmentDes,
      'useAutoMask': useAutoMask,
      'autoCrop': autoCrop,
      'steps': steps,
      'seed': seed,
      'prompt': prompt,
      'poseId': poseId,
      'poseName': poseName,
      'category': category,
      'uploadKind': uploadKind == UploadKind.fabric ? 'fabric' : 'clothing',
      'size': size,
      'garmentImageDataUrl': garmentImageDataUrl.isNotEmpty ? garmentImageDataUrl : null,
      'modelImageDataUrl': modelImageDataUrl.isNotEmpty ? modelImageDataUrl : null,
      'backgroundImageDataUrl': backgroundImageDataUrl.isNotEmpty ? backgroundImageDataUrl : null,
      'poseGuideDataUrl': poseGuideDataUrl.isNotEmpty ? poseGuideDataUrl : null,
      'maskImageDataUrl': maskImageDataUrl.isNotEmpty ? maskImageDataUrl : null,
    };

    final res = await _client
        .post(
          Uri.parse(endpoint),
          headers: headers,
          body: jsonEncode(payload),
        )
        .timeout(const Duration(seconds: 120));

    final body = _safeDecodeJson(res.body);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      final errMsg = body['error']?.toString() ??
          body['message']?.toString() ??
          'AI endpoint failed with HTTP ${res.statusCode}';
      throw AiApiException(errMsg, statusCode: res.statusCode);
    }

    final imageDataUrl = body['imageDataUrl']?.toString() ?? '';
    if (imageDataUrl.isNotEmpty) {
      return AiGenerationOutput(
        dataUrl: imageDataUrl,
        maskedDataUrl: body['maskedImageDataUrl']?.toString() ?? '',
        mimeType: body['mimeType']?.toString() ?? 'image/png',
        text: body['text']?.toString() ?? '',
      );
    }

    final b64Json = body['b64_json']?.toString() ?? '';
    if (b64Json.isNotEmpty) {
      final mime = body['mimeType']?.toString() ?? 'image/png';
      return AiGenerationOutput(
        dataUrl: 'data:$mime;base64,$b64Json',
        maskedDataUrl: body['maskedImageDataUrl']?.toString() ?? '',
        mimeType: mime,
        text: body['text']?.toString() ?? '',
      );
    }

    throw AiApiException('AI endpoint response did not include an output image.');
  }

  Future<AiGenerationOutput> _callGeminiDirect({
    required String apiKey,
    required String model,
    required String prompt,
    required UploadKind uploadKind,
    required String garmentImageDataUrl,
    required String modelImageDataUrl,
    required String backgroundImageDataUrl,
    required String poseGuideDataUrl,
  }) async {
    final parts = <Map<String, dynamic>>[
      {'text': prompt},
    ];

    void addRef(String label, String dataUrl) {
      if (dataUrl.isEmpty) return;
      final split = _splitMimeAndBase64(dataUrl);
      if (split == null) return;
      parts.add({'text': label});
      parts.add({
        'inlineData': {'mimeType': split.key, 'data': split.value}
      });
    }

    addRef(
      uploadKind == UploadKind.fabric ? 'Fabric Swatch Reference:' : 'Garment Reference:',
      garmentImageDataUrl,
    );
    addRef('Model / Person Reference:', modelImageDataUrl);
    addRef('Background Scene Reference:', backgroundImageDataUrl);
    addRef('3D Posture Guide:', poseGuideDataUrl);

    final uri = Uri.parse(
      'https://generativelanguage.googleapis.com/v1beta/models/${Uri.encodeComponent(model)}:generateContent',
    ).replace(queryParameters: {'key': apiKey});

    final res = await _client
        .post(
          uri,
          headers: {'Content-Type': 'application/json'},
          body: jsonEncode({
            'contents': [
              {'parts': parts}
            ],
            'generationConfig': {
              'responseModalities': ['TEXT', 'IMAGE'],
            },
          }),
        )
        .timeout(const Duration(seconds: 120));

    final body = _safeDecodeJson(res.body);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      final errObj = body['error'];
      final msg = errObj is Map ? errObj['message']?.toString() : null;
      throw AiApiException(
        msg ?? 'Gemini API error (HTTP ${res.statusCode})',
        statusCode: res.statusCode,
      );
    }

    final candidates = body['candidates'];
    if (candidates is List && candidates.isNotEmpty) {
      final content = (candidates.first as Map)['content'];
      final respParts = content is Map ? content['parts'] : null;
      if (respParts is List) {
        final notes = <String>[];
        for (final part in respParts) {
          if (part is! Map) continue;
          if (part['text'] != null) notes.add(part['text'].toString());
          final inline = part['inlineData'] ?? part['inline_data'];
          if (inline is Map && inline['data'] != null) {
            final mime = (inline['mimeType'] ?? inline['mime_type'] ?? 'image/png').toString();
            final data = inline['data'].toString();
            return AiGenerationOutput(
              dataUrl: 'data:$mime;base64,$data',
              mimeType: mime,
              text: notes.join(' ').trim(),
            );
          }
        }
        if (notes.isNotEmpty) {
          throw AiApiException(notes.join(' ').trim());
        }
      }
    }
    throw AiApiException('Gemini returned no image output.');
  }

  Future<AiGenerationOutput> _callOpenAiDirect({
    required String apiKey,
    required String model,
    required String prompt,
    required String size,
    required String garmentImageDataUrl,
    required String modelImageDataUrl,
    required String backgroundImageDataUrl,
    required String poseGuideDataUrl,
  }) async {
    final refs = [
      garmentImageDataUrl,
      modelImageDataUrl,
      backgroundImageDataUrl,
      poseGuideDataUrl,
    ].where((s) => s.isNotEmpty).toList();

    http.Response res;
    if (refs.isNotEmpty) {
      final req = http.MultipartRequest(
        'POST',
        Uri.parse('https://api.openai.com/v1/images/edits'),
      );
      req.headers['Authorization'] = 'Bearer $apiKey';
      req.fields['model'] = model;
      req.fields['prompt'] = prompt;
      req.fields['size'] = size;
      final fieldName = refs.length > 1 ? 'image[]' : 'image';
      for (var i = 0; i < refs.length; i++) {
        final bytes = decodeDataUrlBytes(refs[i]);
        if (bytes == null) continue;
        final isJpg = refs[i].toLowerCase().contains('image/jpeg');
        req.files.add(
          http.MultipartFile.fromBytes(
            fieldName,
            bytes,
            filename: 'ref_$i.${isJpg ? 'jpg' : 'png'}',
          ),
        );
      }
      final streamed = await _client.send(req).timeout(const Duration(seconds: 120));
      res = await http.Response.fromStream(streamed);
    } else {
      res = await _client
          .post(
            Uri.parse('https://api.openai.com/v1/images/generations'),
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer $apiKey',
            },
            body: jsonEncode({
              'model': model,
              'prompt': prompt,
              'size': size,
            }),
          )
          .timeout(const Duration(seconds: 120));
    }

    final body = _safeDecodeJson(res.body);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      final errObj = body['error'];
      final msg = errObj is Map ? errObj['message']?.toString() : null;
      throw AiApiException(
        msg ?? 'OpenAI image API error (HTTP ${res.statusCode})',
        statusCode: res.statusCode,
      );
    }

    final dataList = body['data'];
    if (dataList is List && dataList.isNotEmpty && dataList.first is Map) {
      final first = dataList.first as Map;
      final b64 = first['b64_json']?.toString() ?? '';
      if (b64.isNotEmpty) {
        return AiGenerationOutput(
          dataUrl: 'data:image/png;base64,$b64',
          mimeType: 'image/png',
        );
      }
      final url = first['url']?.toString() ?? '';
      if (url.isNotEmpty) {
        return AiGenerationOutput(dataUrl: url, mimeType: 'image/png');
      }
    }
    throw AiApiException('OpenAI returned no image data.');
  }

  Map<String, dynamic> _safeDecodeJson(String raw) {
    if (raw.trim().isEmpty) return {};
    try {
      final decoded = jsonDecode(raw);
      return decoded is Map<String, dynamic> ? decoded : {};
    } catch (_) {
      return {};
    }
  }

  MapEntry<String, String>? _splitMimeAndBase64(String dataUrl) {
    final idx = dataUrl.indexOf(',');
    if (idx <= 0 || !dataUrl.startsWith('data:')) return null;
    final meta = dataUrl.substring(5, idx);
    final semi = meta.indexOf(';');
    final mime = semi > 0 ? meta.substring(0, semi) : 'image/png';
    return MapEntry(mime, dataUrl.substring(idx + 1));
  }

  void dispose() {
    _client.close();
  }
}
