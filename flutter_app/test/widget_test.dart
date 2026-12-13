import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:virtual_try_on_mobile/main.dart';
import 'package:virtual_try_on_mobile/models/studio_state.dart';
import 'package:virtual_try_on_mobile/screens/studio_home_screen.dart';
import 'package:virtual_try_on_mobile/services/ai_api_service.dart';
import 'package:virtual_try_on_mobile/widgets/three_stage_webview.dart';

const String _tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

class FakeStageBridge implements StageBridge {
  @override
  void Function()? onStageReady;

  @override
  void Function(Map<String, dynamic> data)? onUploadProcessed;

  @override
  void Function(String message)? onBridgeError;

  final List<String> calls = [];
  String lastLoadedUrl = '';
  Map<String, dynamic>? lastStateApplied;

  @override
  Future<void> applyState(Map<String, dynamic> stateJson) async {
    calls.add('applyState');
    lastStateApplied = Map<String, dynamic>.from(stateJson);
  }

  @override
  Widget buildStageWidget({
    required StudioState state,
    required VoidCallback onOpenServerConfig,
  }) {
    return buildSharedStageShell(
      state: state,
      bridge: this,
      onOpenServerConfig: onOpenServerConfig,
      innerCanvas: const Center(
        key: Key('fake_3d_canvas'),
        child: Text('Fake 3D Stage'),
      ),
    );
  }

  @override
  void dispose() {}

  @override
  Future<void> loadGarmentUpload({
    required String dataUrl,
    required String filename,
    required String mode,
    String? category,
    Map<String, dynamic>? enhance,
  }) async {
    calls.add('loadGarmentUpload:$filename');
  }

  @override
  Future<void> loadSample(String kind) async {
    calls.add('loadSample:$kind');
    onUploadProcessed?.call({
      'type': 'uploadProcessed',
      'filename': '$kind-sample.png',
      'originalDataUrl': _tinyPngDataUrl,
      'processedDataUrl': _tinyPngDataUrl,
      'dominantHex': '#1C1E24',
      'category': kind == 'jeans' ? 'jeans' : (kind == 'moto' ? 'jacket' : 'tshirt'),
      'uploadMode': kind == 'fabric' ? 'fabric' : 'clothing',
      'confidence': 'high',
      'reason': 'Detected sample $kind cleanly.',
      'cutSummary': 'crew · short sleeve · regular hem',
      'dims': '320×400',
    });
  }

  @override
  Future<void> loadStageUrl(String url) async {
    lastLoadedUrl = url;
    onStageReady?.call();
  }

  @override
  Future<String> renderAiPoseGuide({
    required String poseId,
    String gender = 'female',
    String bottom = 'tpl_jeans',
    String bgId = 'white_studio',
    bool focusUpper = true,
  }) async {
    calls.add('renderAiPoseGuide:$poseId');
    return _tinyPngDataUrl;
  }

  @override
  Future<List<GeneratedShot>> renderSnapshots({
    required List<String> poseIds,
    int width = 1080,
    int height = 1440,
    String format = 'image/png',
  }) async {
    calls.add('renderSnapshots:${poseIds.join(',')}');
    return poseIds.map((id) {
      final pose = StudioCatalog.poseById(id);
      return GeneratedShot(
        id: 'snap_$id',
        mode: StudioMode.nonAi,
        poseId: id,
        poseName: pose.name,
        filename: 'tshirt_$id.png',
        dataUrl: _tinyPngDataUrl,
        width: width,
        height: height,
      );
    }).toList();
  }

  @override
  Future<void> resetStudio() async {
    calls.add('resetStudio');
  }

  @override
  Future<void> setPose(String poseId) async {
    calls.add('setPose:$poseId');
  }

  @override
  Future<void> setTurntable(bool enabled) async {
    calls.add('setTurntable:$enabled');
  }
}

Future<void> scrollAndTap(
  WidgetTester tester,
  Finder finder, {
  double delta = 300.0,
}) async {
  final mainList = find
      .descendant(
        of: find.byType(ListView),
        matching: find.byType(Scrollable),
      )
      .first;
  await tester.scrollUntilVisible(finder, delta, scrollable: mainList);
  await tester.ensureVisible(finder);
  await tester.pumpAndSettle();
  await tester.tap(finder);
  await tester.pumpAndSettle();
}

void main() {
  group('StudioState & Prompt Helpers', () {
    test('parsePromptDirectives distinguishes short-sleeve from shorts', () {
      final res1 = parsePromptDirectives(
        'Short-sleeve button shirt in grey studio',
        category: 'shirt',
      );
      expect(res1.gender, isNull);
      expect(res1.bottom, isNull);
      expect(res1.backgroundId, 'grey_studio');
      expect(res1.fullBody, isFalse);

      final res2 = parsePromptDirectives(
        'On female model wearing denim shorts in outdoor street',
        category: 'tshirt',
      );
      expect(res2.gender, 'female');
      expect(res2.bottom, 'tpl_shorts');
      expect(res2.backgroundId, 'outdoor');
      expect(res2.fullBody, isTrue);
    });

    test('buildIdmGarmentDescription honors cut overrides and fabric upload', () {
      final cut = CutOverrideState(sleeveStyle: 'sleeveless', neckStyle: 'vneck', hemStyle: 'crop');
      expect(
        buildIdmGarmentDescription(category: 'tshirt', cutOverride: cut),
        'cropped sleeveless v-neck tank top',
      );
      expect(
        buildIdmGarmentDescription(uploadKind: UploadKind.fabric, category: 'shirt'),
        'long sleeve button-down shirt made of patterned fabric',
      );
    });

    test('StudioState retains at least one posture and normalizes server URL', () {
      final state = StudioState(initialServerUrl: '192.168.1.40:8090/');
      expect(state.serverBaseUrl, 'http://192.168.1.40:8090');

      state.togglePoseSelected('front_standing');
      expect(state.selectedPoseIds, ['front_standing']);

      state.togglePoseSelected('walking');
      expect(state.selectedPoseIds, ['front_standing', 'walking']);

      state.appendQuickPromptChip('On female fashion model');
      state.appendQuickPromptChip('On female fashion model');
      expect(state.aiPrompt, 'On female fashion model');
    });
  });

  group('AiApiService', () {
    test('checks /api/ai-status and calls /api/ai-tryon cleanly', () async {
      final mockClient = MockClient((req) async {
        if (req.url.path == '/api/ai-status') {
          return http.Response(
            jsonEncode({'gemini': true, 'openai': false, 'hf': true}),
            200,
          );
        }
        if (req.url.path == '/api/ai-tryon') {
          final body = jsonDecode(req.body) as Map<String, dynamic>;
          expect(body['provider'], 'proxy');
          expect(body['poseId'], 'walking');
          return http.Response(
            jsonEncode({
              'imageDataUrl': _tinyPngDataUrl,
              'maskedImageDataUrl': _tinyPngDataUrl,
              'mimeType': 'image/png',
            }),
            200,
          );
        }
        return http.Response(jsonEncode({'error': 'Not found'}), 404);
      });

      final api = AiApiService(client: mockClient);
      final health = await api.checkServerHealth('http://localhost:8090');
      expect(health.reachable, isTrue);
      expect(health.gemini, isTrue);
      expect(health.hf, isTrue);

      final out = await api.generateSingleTryOn(
        serverBaseUrl: 'http://localhost:8090',
        provider: 'proxy',
        prompt: 'Female model walking',
        poseId: 'walking',
      );
      expect(out.dataUrl, _tinyPngDataUrl);
      expect(out.maskedDataUrl, _tinyPngDataUrl);
    });
  });

  group('StudioHomeScreen Widget Flow', () {
    testWidgets('supports Non-AI sample upload, multi-pose export, and AI prompt mode',
        (WidgetTester tester) async {
      final state = StudioState();
      final bridge = FakeStageBridge();
      final mockClient = MockClient((req) async {
        if (req.url.path == '/api/ai-status') {
          return http.Response(jsonEncode({'gemini': true}), 200);
        }
        if (req.url.path == '/api/ai-tryon') {
          return http.Response(jsonEncode({'imageDataUrl': _tinyPngDataUrl}), 200);
        }
        return http.Response('{}', 404);
      });
      final api = AiApiService(client: mockClient);

      await tester.pumpWidget(
        MaterialApp(
          home: StudioHomeScreen(
            state: state,
            stageBridge: bridge,
            apiService: api,
          ),
        ),
      );
      bridge.onStageReady?.call();
      await tester.pumpAndSettle();

      expect(find.text('Virtual Try-On Studio'), findsOneWidget);
      expect(find.text('Non-AI Model'), findsOneWidget);
      expect(find.text('AI Prompt Model'), findsOneWidget);
      expect(find.byKey(const Key('fake_3d_canvas')), findsOneWidget);

      // Load Black Tee sample in Non-AI mode
      await tester.tap(find.text('Black Tee'));
      await tester.pumpAndSettle();
      expect(bridge.calls, contains('loadSample:tee'));
      expect(find.text('HIGH CONFIDENCE'), findsOneWidget);

      // Add a second posture and export Non-AI mannequin images
      final sideChip = find.widgetWithText(FilterChip, 'Side View');
      await scrollAndTap(tester, sideChip);
      expect(find.text('Generate Mannequin Images (2)'), findsOneWidget);

      final nonAiBtn = find.text('Generate Mannequin Images (2)');
      await scrollAndTap(tester, nonAiBtn, delta: 200.0);

      expect(bridge.calls, contains('renderSnapshots:front_standing,side_view'));
      expect(state.shots.length, 2);
      expect(find.text('2 images'), findsOneWidget);

      // Scroll back up to top switch, enter AI Prompt Model, and run AI generation
      await scrollAndTap(tester, find.text('AI Prompt Model'), delta: -350.0);

      final mainList = find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.text('2. AI Outfit Prompt'),
        250.0,
        scrollable: mainList,
      );
      expect(find.text('2. AI Outfit Prompt'), findsOneWidget);
      await scrollAndTap(tester, find.text('On female fashion model'), delta: 250.0);
      expect(find.textContaining('Detected cues: Female Model'), findsOneWidget);

      await scrollAndTap(tester, find.text('Generate AI Try-On Images (2)'));

      expect(state.shots.length, 4);
      expect(find.text('4 images'), findsOneWidget);

      // Open Server config sheet cleanly from AppBar
      await tester.tap(find.text('Server'));
      await tester.pumpAndSettle();
      expect(find.text('Studio Server Connection'), findsOneWidget);
      expect(find.text('Test Connection'), findsOneWidget);
      expect(find.byType(VirtualTryOnApp), findsNothing);
    });
  });
}
