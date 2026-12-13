import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import '../models/studio_state.dart';
import 'stage_bridge_native.dart' if (dart.library.js_interop) 'stage_bridge_web.dart';

/// Factory returning the platform-appropriate 3D stage bridge (`WebViewWidget`
/// on mobile/macOS, or live `HTMLIFrameElement` + postMessage on Flutter Web).
StageBridge createPlatformStageBridge({required String initialUrl}) =>
    createStageBridgeImpl(initialUrl: initialUrl);

/// Abstraction over the embedded Three.js MobileBridge so widgets can run on
/// mobile WebView, Chrome Web iframe, or test mocks interchangeably.
abstract class StageBridge {
  void Function()? onStageReady;
  void Function(Map<String, dynamic> data)? onUploadProcessed;
  void Function(String message)? onBridgeError;

  Future<void> loadGarmentUpload({
    required String dataUrl,
    required String filename,
    required String mode,
    String? category,
    Map<String, dynamic>? enhance,
  });

  Future<void> loadSample(String kind);
  Future<void> applyState(Map<String, dynamic> stateJson);
  Future<void> setPose(String poseId);
  Future<void> setTurntable(bool enabled);
  Future<void> resetStudio();
  Future<List<GeneratedShot>> renderSnapshots({
    required List<String> poseIds,
    int width = 1080,
    int height = 1440,
    String format = 'image/png',
  });
  Future<String> renderAiPoseGuide({
    required String poseId,
    String gender = 'female',
    String bottom = 'tpl_jeans',
    String bgId = 'white_studio',
    bool focusUpper = true,
  });
  Future<void> loadStageUrl(String url);
  Widget buildStageWidget({
    required StudioState state,
    required VoidCallback onOpenServerConfig,
  });
  void dispose();
}

/// Shared JS-channel protocol & Future completion handler for both WebView and Web iframe.
abstract class BaseStageBridge implements StageBridge {
  Completer<List<GeneratedShot>>? _snapshotCompleter;
  Completer<String>? _poseGuideCompleter;

  @override
  void Function()? onStageReady;

  @override
  void Function(Map<String, dynamic> data)? onUploadProcessed;

  @override
  void Function(String message)? onBridgeError;

  /// Dispatches `window.MobileBridge.<method>(arg)` on the underlying host.
  Future<void> dispatchBridgeCall(String method, [Object? arg]);

  void handleRawBridgeJson(String rawJson) {
    try {
      final decoded = jsonDecode(rawJson);
      if (decoded is! Map<String, dynamic>) return;
      final type = decoded['type']?.toString() ?? '';

      if (type == 'stageReady') {
        onStageReady?.call();
      } else if (type == 'uploadProcessed') {
        onUploadProcessed?.call(decoded);
      } else if (type == 'snapshotsReady') {
        final rawShots = (decoded['shots'] as List?) ?? [];
        final parsed = rawShots
            .whereType<Map>()
            .map((s) {
              final poseId = s['poseId']?.toString() ?? 'front_standing';
              final poseName =
                  s['poseName']?.toString() ?? StudioCatalog.poseById(poseId).name;
              return GeneratedShot(
                id: '${DateTime.now().microsecondsSinceEpoch}_$poseId',
                mode: StudioMode.nonAi,
                poseId: poseId,
                poseName: poseName,
                filename: s['filename']?.toString() ?? '${poseId}_non_ai.png',
                dataUrl: s['dataUrl']?.toString() ?? '',
                width: (s['width'] as num?)?.toInt() ?? 1080,
                height: (s['height'] as num?)?.toInt() ?? 1440,
              );
            })
            .where((s) => s.dataUrl.isNotEmpty)
            .toList();

        if (_snapshotCompleter != null && !_snapshotCompleter!.isCompleted) {
          _snapshotCompleter!.complete(parsed);
        }
      } else if (type == 'aiPoseGuideReady') {
        final dataUrl = decoded['dataUrl']?.toString() ?? '';
        if (_poseGuideCompleter != null && !_poseGuideCompleter!.isCompleted) {
          _poseGuideCompleter!.complete(dataUrl);
        }
      } else if (type == 'bridgeError') {
        final errText = decoded['message']?.toString() ?? 'Unknown 3D bridge error';
        if (_snapshotCompleter != null && !_snapshotCompleter!.isCompleted) {
          _snapshotCompleter!.completeError(StateError(errText));
        }
        if (_poseGuideCompleter != null && !_poseGuideCompleter!.isCompleted) {
          _poseGuideCompleter!.completeError(StateError(errText));
        }
        onBridgeError?.call(errText);
      }
    } catch (e) {
      onBridgeError?.call('Failed to parse 3D stage message: $e');
    }
  }

  @override
  Future<void> loadGarmentUpload({
    required String dataUrl,
    required String filename,
    required String mode,
    String? category,
    Map<String, dynamic>? enhance,
  }) {
    return dispatchBridgeCall('loadGarmentUpload', {
      'dataUrl': dataUrl,
      'filename': filename,
      'mode': mode,
      'category': ?category,
      'enhance': ?enhance,
    });
  }

  @override
  Future<void> loadSample(String kind) => dispatchBridgeCall('loadSample', kind);

  @override
  Future<void> applyState(Map<String, dynamic> stateJson) =>
      dispatchBridgeCall('applyState', stateJson);

  @override
  Future<void> setPose(String poseId) => dispatchBridgeCall('setPose', poseId);

  @override
  Future<void> setTurntable(bool enabled) => dispatchBridgeCall('setTurntable', enabled);

  @override
  Future<void> resetStudio() => dispatchBridgeCall('resetStudio');

  @override
  Future<List<GeneratedShot>> renderSnapshots({
    required List<String> poseIds,
    int width = 1080,
    int height = 1440,
    String format = 'image/png',
  }) async {
    _snapshotCompleter = Completer<List<GeneratedShot>>();
    await dispatchBridgeCall('renderSnapshots', {
      'poseIds': poseIds,
      'width': width,
      'height': height,
      'format': format,
    });
    return _snapshotCompleter!.future.timeout(
      const Duration(seconds: 40),
      onTimeout: () => throw TimeoutException('3D Snapshot rendering timed out.'),
    );
  }

  @override
  Future<String> renderAiPoseGuide({
    required String poseId,
    String gender = 'female',
    String bottom = 'tpl_jeans',
    String bgId = 'white_studio',
    bool focusUpper = true,
  }) async {
    _poseGuideCompleter = Completer<String>();
    await dispatchBridgeCall('renderAiPoseGuide', {
      'poseId': poseId,
      'gender': gender,
      'bottom': bottom,
      'bgId': bgId,
      'focusUpper': focusUpper,
    });
    return _poseGuideCompleter!.future.timeout(
      const Duration(seconds: 25),
      onTimeout: () => '',
    );
  }
}

class _ThreeStageCanvasShell extends StatelessWidget {
  const _ThreeStageCanvasShell({
    required this.state,
    required this.bridge,
    required this.onOpenServerConfig,
    required this.child,
  });

  final StudioState state;
  final StageBridge bridge;
  final VoidCallback onOpenServerConfig;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final activePose = StudioCatalog.poseById(state.activePoseId);
    final catLabel = StudioCatalog.categoryById(state.category).label;

    return Container(
      height: 440,
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFE4E0D9)),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            decoration: const BoxDecoration(
              color: Color(0xFFFAF9F6),
              border: Border(bottom: BorderSide(color: Color(0xFFE4E0D9))),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                _StagePill(text: 'Pose: ${activePose.name}'),
                _StagePill(text: 'Size ${state.size} · $catLabel'),
              ],
            ),
          ),
          Expanded(
            child: Container(
              color: const Color(0xFFF6F7FA),
              child: Stack(
                children: [
                  Positioned.fill(child: child),
                  if (!state.stageReady)
                    Positioned(
                      top: 12,
                      left: 12,
                      right: 12,
                      child: Material(
                        color: const Color(0xFF181A20).withValues(alpha: 0.90),
                        borderRadius: BorderRadius.circular(12),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                          child: Row(
                            children: [
                              const SizedBox(
                                width: 14,
                                height: 14,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Text(
                                  'Loading 3D studio from ${state.serverBaseUrl}…',
                                  style: const TextStyle(color: Colors.white, fontSize: 12),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              TextButton(
                                onPressed: onOpenServerConfig,
                                style: TextButton.styleFrom(
                                  foregroundColor: const Color(0xFF93C5FD),
                                  padding: const EdgeInsets.symmetric(horizontal: 8),
                                  minimumSize: Size.zero,
                                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                ),
                                child: const Text('Server URL', style: TextStyle(fontSize: 12)),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            decoration: const BoxDecoration(
              color: Color(0xFFFAF9F6),
              border: Border(top: BorderSide(color: Color(0xFFE4E0D9))),
            ),
            child: Row(
              children: [
                Expanded(
                  child: SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: StudioCatalog.poses.map((pose) {
                        final selected = state.activePoseId == pose.id;
                        return Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: ChoiceChip(
                            label: Text(
                              pose.shortLabel,
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                color: selected ? Colors.white : const Color(0xFF181A20),
                              ),
                            ),
                            selected: selected,
                            selectedColor: const Color(0xFF181A20),
                            backgroundColor: Colors.white,
                            visualDensity: VisualDensity.compact,
                            side: BorderSide(
                              color: selected
                                  ? const Color(0xFF181A20)
                                  : const Color(0xFFD5D1C8),
                            ),
                            onSelected: (_) {
                              state.setActivePose(pose.id);
                              bridge.setPose(pose.id);
                            },
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                ),
                const SizedBox(width: 6),
                ActionChip(
                  avatar: Icon(
                    Icons.rotate_right,
                    size: 15,
                    color: state.turntable ? Colors.white : const Color(0xFF181A20),
                  ),
                  label: Text(
                    '360°',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: state.turntable ? Colors.white : const Color(0xFF181A20),
                    ),
                  ),
                  backgroundColor: state.turntable
                      ? const Color(0xFF4F46E5)
                      : Colors.white,
                  side: BorderSide(
                    color: state.turntable
                        ? const Color(0xFF4F46E5)
                        : const Color(0xFFD5D1C8),
                  ),
                  visualDensity: VisualDensity.compact,
                  onPressed: () {
                    final next = !state.turntable;
                    state.setTurntable(next);
                    bridge.setTurntable(next);
                  },
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _StagePill extends StatelessWidget {
  const _StagePill({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.92),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: const Color(0xFFE4E0D9)),
      ),
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w600,
          color: Color(0xFF181A20),
        ),
      ),
    );
  }
}

/// Shared UI shell wrapping either a live WebView, Web iframe, or mock test canvas.
Widget buildSharedStageShell({
  required StudioState state,
  required StageBridge bridge,
  required VoidCallback onOpenServerConfig,
  required Widget innerCanvas,
}) {
  return _ThreeStageCanvasShell(
    state: state,
    bridge: bridge,
    onOpenServerConfig: onOpenServerConfig,
    child: innerCanvas,
  );
}
