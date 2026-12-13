import 'dart:async';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import '../models/studio_state.dart';
import '../services/ai_api_service.dart';
import '../widgets/gallery_sheet.dart';
import '../widgets/studio_controls.dart';
import '../widgets/three_stage_webview.dart';

class StudioHomeScreen extends StatefulWidget {
  const StudioHomeScreen({
    super.key,
    this.state,
    this.stageBridge,
    this.apiService,
    this.imagePicker,
  });

  final StudioState? state;
  final StageBridge? stageBridge;
  final AiApiService? apiService;
  final ImagePicker? imagePicker;

  @override
  State<StudioHomeScreen> createState() => _StudioHomeScreenState();
}

class _StudioHomeScreenState extends State<StudioHomeScreen> {
  late final StudioState _state;
  late final StageBridge _bridge;
  late final AiApiService _api;
  late final ImagePicker _picker;
  late final TextEditingController _promptCtrl;

  bool _ownsState = false;
  bool _ownsBridge = false;
  bool _ownsApi = false;

  @override
  void initState() {
    super.initState();
    if (widget.state != null) {
      _state = widget.state!;
    } else {
      _state = StudioState();
      _ownsState = true;
    }

    if (widget.stageBridge != null) {
      _bridge = widget.stageBridge!;
    } else {
      _bridge = createPlatformStageBridge(initialUrl: _state.stageUrl);
      _ownsBridge = true;
    }

    if (widget.apiService != null) {
      _api = widget.apiService!;
    } else {
      _api = AiApiService();
      _ownsApi = true;
    }

    _picker = widget.imagePicker ?? ImagePicker();
    _promptCtrl = TextEditingController(text: _state.aiPrompt);

    _bridge.onStageReady = () {
      if (!mounted) return;
      _state.setStageReady(true);
      _bridge.applyState(_state.toBridgeStateJson());
    };

    _bridge.onUploadProcessed = (data) {
      if (!mounted) return;
      _state.applyUploadProcessed(
        filename: data['filename']?.toString() ?? _state.filename,
        originalDataUrl: data['originalDataUrl']?.toString() ?? '',
        processedDataUrl: data['processedDataUrl']?.toString() ?? '',
        dominantHex: data['dominantHex']?.toString() ?? '#1E2026',
        category: data['category']?.toString() ?? _state.category,
        uploadMode: data['uploadMode']?.toString() ?? 'clothing',
        confidence: data['confidence']?.toString() ?? 'medium',
        reason: data['reason']?.toString() ?? '',
        cutSummary: data['cutSummary']?.toString() ?? '',
        dims: data['dims']?.toString() ?? '',
      );
    };

    _bridge.onBridgeError = (msg) {
      if (!mounted) return;
      _state.setError(msg);
    };

    unawaited(_refreshServerStatus());
  }

  @override
  void dispose() {
    _promptCtrl.dispose();
    if (_ownsBridge) _bridge.dispose();
    if (_ownsApi) _api.dispose();
    if (_ownsState) _state.dispose();
    super.dispose();
  }

  Future<void> _refreshServerStatus() async {
    final status = await _api.checkServerHealth(_state.serverBaseUrl);
    if (!mounted) return;
    _state.setServerStatus(status);
  }

  Future<String?> _pickImageAsDataUrl(ImageSource source) async {
    final file = await _picker.pickImage(
      source: source,
      maxWidth: 1400,
      maxHeight: 1600,
      imageQuality: 92,
    );
    if (file == null) return null;
    final bytes = await file.readAsBytes();
    final lower = file.name.toLowerCase();
    final mime = (lower.endsWith('.jpg') || lower.endsWith('.jpeg'))
        ? 'image/jpeg'
        : lower.endsWith('.webp')
            ? 'image/webp'
            : 'image/png';
    return encodeDataUrl(bytes, mimeType: mime);
  }

  Future<void> _pickProductPhoto(ImageSource source) async {
    try {
      final dataUrl = await _pickImageAsDataUrl(source);
      if (dataUrl == null) return;
      _state.setProcessingUpload(true, status: 'Enhancing & detecting garment…');
      await _bridge.loadGarmentUpload(
        dataUrl: dataUrl,
        filename: source == ImageSource.camera ? 'camera-capture.jpg' : 'uploaded-garment.jpg',
        mode: _state.uploadMode == UploadKind.fabric ? 'fabric' : 'clothing',
        enhance: _state.enhance.toJson(),
      );
    } catch (e) {
      _state.setError('Failed to process photo: $e');
    }
  }

  Future<void> _loadSample(String kind) async {
    _state.setProcessingUpload(true, status: 'Loading sample product…');
    try {
      await _bridge.loadSample(kind);
    } catch (e) {
      _state.setError('Could not load sample ($kind): $e');
    }
  }

  Future<void> _pickCustomBackground() async {
    try {
      final dataUrl = await _pickImageAsDataUrl(ImageSource.gallery);
      if (dataUrl == null) return;
      _state.setCustomBackground(dataUrl);
      await _bridge.applyState(_state.toBridgeStateJson());
    } catch (e) {
      _state.setError('Could not load custom background: $e');
    }
  }

  Future<void> _pickAiModelReference() async {
    try {
      final dataUrl = await _pickImageAsDataUrl(ImageSource.gallery);
      if (dataUrl == null) return;
      _state.setAiModelImage(dataUrl, filename: 'model-reference.jpg');
    } catch (e) {
      _state.setError('Could not load model photo: $e');
    }
  }

  Future<void> _pickAiBackgroundReference() async {
    try {
      final dataUrl = await _pickImageAsDataUrl(ImageSource.gallery);
      if (dataUrl == null) return;
      _state.setAiBgImage(dataUrl, filename: 'scene-reference.jpg');
    } catch (e) {
      _state.setError('Could not load scene photo: $e');
    }
  }

  Future<void> _loadIdmSample(String filename) async {
    _state.setStatus('Downloading $filename from server…');
    try {
      final dataUrl = await _api.fetchIdmSample(_state.serverBaseUrl, filename);
      if (!mounted) return;
      _state.setAiModelImage(dataUrl, filename: filename);
      _state.setStatus('Loaded real human sample ($filename).');
    } catch (e) {
      _state.setError('Sample model error: $e');
    }
  }

  Future<void> _generateNonAiShots() async {
    final poses = _state.selectedPoseIds;
    if (poses.isEmpty) {
      _state.setError('Select at least one posture to generate.');
      return;
    }
    _state.setGenerating(true, status: 'Rendering ${poses.length} 3D posture images…');
    try {
      await _bridge.applyState(_state.toBridgeStateJson());
      final shots = await _bridge.renderSnapshots(poseIds: poses);
      if (!mounted) return;
      _state.addGeneratedShots(shots);
    } catch (e) {
      if (!mounted) return;
      _state.setError('3D conversion failed: $e');
    }
  }

  Future<void> _generateAiShots() async {
    // Send the untouched original photo (already capped at 1400x1600 by the picker):
    // it is the ground truth for colour, print and construction, unlike the cut-out.
    final garmentDataUrl = _state.originalDataUrl.isNotEmpty
        ? _state.originalDataUrl
        : _state.processedDataUrl;
    final hasCustomPrompt = _state.aiPrompt.trim().isNotEmpty;

    if (garmentDataUrl.isEmpty && !hasCustomPrompt) {
      _state.setError('Upload a clothing/fabric photo or enter an AI prompt first.');
      return;
    }

    final poseIds = _state.selectedPoseIds;
    final directives = parsePromptDirectives(
      _state.aiPrompt,
      category: _state.category,
      uploadKind: _state.uploadMode,
      cutOverride: _state.cutOverride,
    );

    final resolvedGender = directives.gender ?? _state.gender;
    final resolvedBg = directives.backgroundId ?? _state.backgroundId;
    final resolvedBottom = directives.bottom ?? 'tpl_jeans';

    _state.setGenerating(true, status: 'Generating ${poseIds.length} AI try-on images…');
    final results = <GeneratedShot>[];

    try {
      for (var i = 0; i < poseIds.length; i++) {
        final pose = StudioCatalog.poseById(poseIds[i]);
        if (mounted) {
          _state.setStatus('AI generating ${i + 1}/${poseIds.length}: ${pose.name}…');
        }

        String poseGuideUrl = '';
        if (_state.useMannequinPoseGuide) {
          try {
            poseGuideUrl = await _bridge.renderAiPoseGuide(
              poseId: pose.id,
              gender: resolvedGender,
              bottom: resolvedBottom,
              bgId: resolvedBg,
              focusUpper: !directives.fullBody,
            );
          } catch (_) {
            poseGuideUrl = '';
          }
        }

        final prompt = buildAiPrompt(
          uploadKind: _state.uploadMode,
          category: _state.category,
          hasGarmentImage: garmentDataUrl.isNotEmpty,
          hasModelImage: _state.aiModelDataUrl.isNotEmpty,
          hasBackgroundImage: _state.aiBgDataUrl.isNotEmpty || _state.customBgDataUrl.isNotEmpty,
          hasPoseGuide: poseGuideUrl.isNotEmpty,
          modelDesc: resolvedGender == 'male'
              ? 'male fashion studio model'
              : 'female fashion studio model',
          backgroundId: resolvedBg,
          userPrompt: _state.aiPrompt,
          poseId: pose.id,
        );

        final effectiveModelImg = _state.aiModelDataUrl.isNotEmpty
            ? _state.aiModelDataUrl
            : (_state.useMannequinPoseGuide ? poseGuideUrl : '');

        final output = await _api.generateSingleTryOn(
          serverBaseUrl: _state.serverBaseUrl,
          provider: _state.aiProvider,
          prompt: prompt,
          model: _state.aiModel,
          apiKey: _state.aiApiKey,
          customEndpoint: _state.customEndpoint,
          garmentDes: hasCustomPrompt
              ? directives.idmGarmentDes
              : buildIdmGarmentDescription(
                  uploadKind: _state.uploadMode,
                  category: _state.category,
                  cutOverride: _state.cutOverride,
                ),
          useAutoMask: _state.aiAutoMask,
          autoCrop: _state.aiAutoCrop,
          steps: _state.aiSteps,
          seed: _state.aiSeed + i,
          poseId: pose.id,
          poseName: pose.name,
          category: _state.category,
          uploadKind: _state.uploadMode,
          size: _state.aiSize,
          garmentImageDataUrl: garmentDataUrl,
          modelImageDataUrl: effectiveModelImg,
          backgroundImageDataUrl: _state.aiBgDataUrl.isNotEmpty
              ? _state.aiBgDataUrl
              : _state.customBgDataUrl,
          poseGuideDataUrl: poseGuideUrl,
        );

        final ext = output.mimeType.contains('jpeg') ? 'jpg' : 'png';
        results.add(
          GeneratedShot(
            id: '${DateTime.now().microsecondsSinceEpoch}_ai_${pose.id}',
            mode: StudioMode.ai,
            poseId: pose.id,
            poseName: pose.name,
            filename: 'ai_${_state.category}_${pose.id}.$ext',
            dataUrl: output.dataUrl,
            maskedDataUrl: output.maskedDataUrl,
            mimeType: output.mimeType,
            prompt: prompt,
            notes: output.text,
          ),
        );
      }

      if (!mounted) return;
      _state.addGeneratedShots(results);
    } catch (e) {
      if (!mounted) return;
      _state.setError('AI generation failed: $e');
    }
  }

  void _openServerConfigSheet() {
    final urlCtrl = TextEditingController(text: _state.serverBaseUrl);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (ctx, setSheetState) {
            final status = _state.serverStatus;
            return Padding(
              padding: EdgeInsets.fromLTRB(
                18,
                18,
                18,
                MediaQuery.of(ctx).viewInsets.bottom + 24,
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text(
                    'Studio Server Connection',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: kInk),
                  ),
                  const SizedBox(height: 6),
                  const Text(
                    'Connect to your running Python server (`python3 server.py 8090`). For Android Emulator use 10.0.2.2:8090; for a real phone use your computer’s Wi-Fi LAN IP.',
                    style: TextStyle(fontSize: 12, color: kMuted, height: 1.35),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: urlCtrl,
                    keyboardType: TextInputType.url,
                    decoration: InputDecoration(
                      labelText: 'Server Base URL',
                      hintText: 'http://localhost:8090',
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    children: [
                      ActionChip(
                        label: const Text('iOS / macOS (localhost:8090)', style: TextStyle(fontSize: 11)),
                        onPressed: () => urlCtrl.text = 'http://localhost:8090',
                      ),
                      ActionChip(
                        label: const Text('Android Emulator (10.0.2.2:8090)', style: TextStyle(fontSize: 11)),
                        onPressed: () => urlCtrl.text = 'http://10.0.2.2:8090',
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: status.reachable ? const Color(0xFFECFDF5) : const Color(0xFFFEF2F2),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      status.reachable
                          ? 'Connected · ${status.summaryLabel()}'
                          : (status.errorMessage.isNotEmpty ? status.errorMessage : 'Not connected yet'),
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: status.reachable ? const Color(0xFF065F46) : const Color(0xFF991B1B),
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () async {
                            _state.setServerBaseUrl(urlCtrl.text);
                            await _refreshServerStatus();
                            setSheetState(() {});
                          },
                          child: const Text('Test Connection'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: FilledButton(
                          style: FilledButton.styleFrom(backgroundColor: kInk),
                          onPressed: () async {
                            _state.setServerBaseUrl(urlCtrl.text);
                            Navigator.of(ctx).pop();
                            await _bridge.loadStageUrl(_state.stageUrl);
                            await _refreshServerStatus();
                          },
                          child: const Text('Save & Reload Stage'),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }

  void _syncBridgeState() {
    _bridge.applyState(_state.toBridgeStateJson());
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _state,
      builder: (context, _) {
        final isNonAi = _state.mode == StudioMode.nonAi;
        return Scaffold(
          backgroundColor: kStudioBg,
          appBar: AppBar(
            backgroundColor: Colors.white,
            surfaceTintColor: Colors.white,
            elevation: 0,
            titleSpacing: 16,
            title: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Virtual Try-On Studio',
                  style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                    color: kInk,
                    letterSpacing: -0.3,
                  ),
                ),
                Text(
                  isNonAi ? 'NON-AI · THREE.JS 3D FITTING' : 'AI · PROMPT VIRTUAL TRY-ON',
                  style: const TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    color: kMuted,
                    letterSpacing: 0.6,
                  ),
                ),
              ],
            ),
            actions: [
              Padding(
                padding: const EdgeInsets.only(right: 4),
                child: ActionChip(
                  onPressed: _openServerConfigSheet,
                  avatar: Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: _state.serverStatus.reachable
                          ? const Color(0xFF10B981)
                          : const Color(0xFFEF4444),
                      shape: BoxShape.circle,
                    ),
                  ),
                  label: const Text('Server', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600)),
                  backgroundColor: const Color(0xFFF8F7F4),
                  side: const BorderSide(color: kCardBorder),
                  visualDensity: VisualDensity.compact,
                ),
              ),
              IconButton(
                icon: const Icon(Icons.refresh_rounded, color: kInk),
                tooltip: 'Reset Studio',
                onPressed: () {
                  _state.resetStudio();
                  _promptCtrl.text = '';
                  _bridge.resetStudio();
                },
              ),
            ],
          ),
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(14, 14, 14, 32),
              children: [
                _buildModeToggle(),
                if (_state.errorMessage.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  _StatusBanner(text: _state.errorMessage, isError: true),
                ] else if (_state.statusMessage.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  _StatusBanner(text: _state.statusMessage, isError: false),
                ],
                const SizedBox(height: 12),
                UploadAndDetectionCard(
                  state: _state,
                  onPickGallery: () => _pickProductPhoto(ImageSource.gallery),
                  onPickCamera: () => _pickProductPhoto(ImageSource.camera),
                  onLoadSample: _loadSample,
                  onUploadModeChanged: (next) {
                    _state.setUploadMode(next);
                    _syncBridgeState();
                  },
                  onCategoryChanged: (catId) {
                    _state.setCategory(catId);
                    _syncBridgeState();
                  },
                ),
                const SizedBox(height: 12),
                // Keep the WebView mounted via Offstage so switching between AI and Non-AI
                // never destroys WebGL textures or forces a full page reload.
                Offstage(
                  offstage: !isNonAi,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _bridge.buildStageWidget(
                        state: _state,
                        onOpenServerConfig: _openServerConfigSheet,
                      ),
                      const SizedBox(height: 12),
                      _buildNonAiStylingCard(),
                      const SizedBox(height: 12),
                      _buildFineTuneDrawer(),
                      const SizedBox(height: 12),
                      _buildNonAiExportCard(),
                    ],
                  ),
                ),
                if (!isNonAi) ...[
                  _buildAiPromptHeroCard(),
                  const SizedBox(height: 12),
                  _buildAiBackdropAndPosesCard(),
                  const SizedBox(height: 12),
                  _buildAiReferencesDrawer(),
                  const SizedBox(height: 12),
                  _buildAiGenerateButton(),
                ],
                const SizedBox(height: 16),
                GeneratedResultsSection(
                  shots: _state.shots,
                  onClear: _state.clearShots,
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildModeToggle() {
    final isNonAi = _state.mode == StudioMode.nonAi;
    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: kCardBorder),
      ),
      child: Row(
        children: [
          Expanded(
            child: _ModeTabButton(
              icon: Icons.view_in_ar_rounded,
              label: 'Non-AI Model',
              selected: isNonAi,
              onTap: () => _state.setMode(StudioMode.nonAi),
            ),
          ),
          Expanded(
            child: _ModeTabButton(
              icon: Icons.auto_awesome_rounded,
              label: 'AI Prompt Model',
              selected: !isNonAi,
              accentColor: kIndigo,
              onTap: () => _state.setMode(StudioMode.ai),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildNonAiStylingCard() {
    return StudioCard(
      title: '2. Mannequin & Background',
      badge: '${_state.gender == 'female' ? 'Female' : 'Male'} · Size ${_state.size}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Model & Size',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kInk),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ...StudioCatalog.mannequinGenders.map((entry) {
                final sel = _state.gender == entry.key;
                return ChoiceChip(
                  label: Text(entry.value, style: const TextStyle(fontSize: 12)),
                  selected: sel,
                  selectedColor: kInk,
                  labelStyle: TextStyle(color: sel ? Colors.white : kInk, fontWeight: FontWeight.w600),
                  onSelected: (_) {
                    _state.setGender(entry.key);
                    _syncBridgeState();
                  },
                );
              }),
              ...StudioCatalog.mannequinSizes.map((entry) {
                final sel = _state.size == entry.key;
                return ChoiceChip(
                  label: Text(entry.value, style: const TextStyle(fontSize: 12)),
                  selected: sel,
                  selectedColor: kInk,
                  labelStyle: TextStyle(color: sel ? Colors.white : kInk, fontWeight: FontWeight.w600),
                  onSelected: (_) {
                    _state.setSize(entry.key);
                    _syncBridgeState();
                  },
                );
              }),
            ],
          ),
          const SizedBox(height: 12),
          const Text(
            'Mannequin Finish',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kInk),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: StudioCatalog.mannequinFinishes.map((entry) {
              final sel = _state.mannequinFinish == entry.key;
              return ChoiceChip(
                label: Text(entry.value, style: const TextStyle(fontSize: 12)),
                selected: sel,
                selectedColor: kInk,
                labelStyle: TextStyle(color: sel ? Colors.white : kInk, fontWeight: FontWeight.w600),
                onSelected: (_) {
                  _state.setMannequinFinish(entry.key);
                  _syncBridgeState();
                },
              );
            }).toList(),
          ),
          const SizedBox(height: 12),
          const Text(
            'Studio Background',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kInk),
          ),
          const SizedBox(height: 8),
          BackgroundSelectorRow(
            selectedId: _state.backgroundId,
            hasCustomImage: _state.customBgDataUrl.isNotEmpty,
            onSelect: (bgId) {
              _state.setBackgroundId(bgId);
              _syncBridgeState();
            },
            onPickCustomBackground: _pickCustomBackground,
          ),
        ],
      ),
    );
  }

  Widget _buildFineTuneDrawer() {
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: const BorderSide(color: kCardBorder),
      ),
      clipBehavior: Clip.antiAlias,
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          title: const Text(
            'Fine-Tune Enhancement, Cut & Fabric',
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: kInk),
          ),
          subtitle: const Text(
            'Optional cutout cleaning, sleeve/neck overrides & fabric sheen',
            style: TextStyle(fontSize: 11, color: kMuted),
          ),
          childrenPadding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
          children: [
            SwitchListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: const Text('Remove Photo Background', style: TextStyle(fontSize: 13)),
              value: _state.enhance.removeBackground,
              onChanged: (v) {
                setState(() => _state.enhance.removeBackground = v);
                _syncBridgeState();
              },
            ),
            SwitchListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: const Text('Clean Inner Gaps (Collar / Sleeves)', style: TextStyle(fontSize: 13)),
              value: _state.enhance.removeInnerCutouts,
              onChanged: (v) {
                setState(() => _state.enhance.removeInnerCutouts = v);
                _syncBridgeState();
              },
            ),
            SwitchListTile(
              dense: true,
              contentPadding: EdgeInsets.zero,
              title: const Text('Auto Crop & Color Enhance', style: TextStyle(fontSize: 13)),
              value: _state.enhance.autoEnhance,
              onChanged: (v) {
                setState(() => _state.enhance.autoEnhance = v);
                _syncBridgeState();
              },
            ),
            const Divider(height: 18),
            Row(
              children: [
                Expanded(
                  child: DropdownButtonFormField<String>(
                    initialValue: _state.cutOverride.sleeveStyle,
                    decoration: const InputDecoration(labelText: 'Sleeves', isDense: true),
                    items: const [
                      DropdownMenuItem(value: 'auto', child: Text('Auto')),
                      DropdownMenuItem(value: 'short', child: Text('Short Sleeve')),
                      DropdownMenuItem(value: 'three_quarter', child: Text('3/4 Sleeve')),
                      DropdownMenuItem(value: 'long', child: Text('Long Sleeve')),
                      DropdownMenuItem(value: 'sleeveless', child: Text('Sleeveless')),
                    ],
                    onChanged: (val) {
                      if (val == null) return;
                      setState(() => _state.cutOverride.sleeveStyle = val);
                      _syncBridgeState();
                    },
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: DropdownButtonFormField<String>(
                    initialValue: _state.cutOverride.hemStyle,
                    decoration: const InputDecoration(labelText: 'Hem Length', isDense: true),
                    items: const [
                      DropdownMenuItem(value: 'auto', child: Text('Auto')),
                      DropdownMenuItem(value: 'regular', child: Text('Regular')),
                      DropdownMenuItem(value: 'crop', child: Text('Cropped')),
                      DropdownMenuItem(value: 'longline', child: Text('Longline')),
                    ],
                    onChanged: (val) {
                      if (val == null) return;
                      setState(() => _state.cutOverride.hemStyle = val);
                      _syncBridgeState();
                    },
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: DropdownButtonFormField<String>(
                    initialValue: _state.texMap.finish,
                    decoration: const InputDecoration(labelText: 'Fabric Surface', isDense: true),
                    items: StudioCatalog.fabricFinishes
                        .map((e) => DropdownMenuItem(value: e.key, child: Text(e.value)))
                        .toList(),
                    onChanged: (val) {
                      if (val == null) return;
                      setState(() => _state.texMap.finish = val);
                      _syncBridgeState();
                    },
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: SwitchListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Mirror Back', style: TextStyle(fontSize: 12)),
                    value: _state.texMap.mirrorBack,
                    onChanged: (v) {
                      setState(() => _state.texMap.mirrorBack = v);
                      _syncBridgeState();
                    },
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildNonAiExportCard() {
    final count = _state.selectedPoseIds.length;
    return StudioCard(
      title: '3. Convert on Mannequin (Postures)',
      badge: '$count selected',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          PostureMultiSelector(
            state: _state,
            onTogglePose: _state.togglePoseSelected,
            onSelectAll: _state.selectAllPoses,
          ),
          const SizedBox(height: 14),
          FilledButton.icon(
            onPressed: _state.isGenerating ? null : _generateNonAiShots,
            style: FilledButton.styleFrom(
              backgroundColor: kInk,
              padding: const EdgeInsets.symmetric(vertical: 14),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
            ),
            icon: _state.isGenerating
                ? const SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                  )
                : const Icon(Icons.camera_enhance_outlined, size: 18),
            label: Text(
              _state.isGenerating
                  ? 'Rendering 3D Poses…'
                  : 'Generate Mannequin Images ($count)',
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildAiPromptHeroCard() {
    final parsed = parsePromptDirectives(
      _state.aiPrompt,
      category: _state.category,
      uploadKind: _state.uploadMode,
      cutOverride: _state.cutOverride,
    );
    final summaryTokens = <String>[
      if (parsed.gender != null) parsed.gender == 'female' ? 'Female Model' : 'Male Model',
      if (parsed.bottom != null) parsed.bottom!.replaceFirst('tpl_', '').replaceAll('_', ' '),
      if (parsed.backgroundId != null) StudioCatalog.backgroundById(parsed.backgroundId!).name,
      if (parsed.fullBody) 'Full-body',
    ];

    return StudioCard(
      title: '2. AI Outfit Prompt',
      badge: 'Prompt-Driven',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          TextField(
            controller: _promptCtrl,
            minLines: 3,
            maxLines: 5,
            onChanged: _state.setAiPrompt,
            decoration: InputDecoration(
              hintText:
                  'e.g. Worn by a female fashion model with high-waisted jeans in a warm editorial studio…',
              hintStyle: const TextStyle(fontSize: 13, color: kMuted),
              filled: true,
              fillColor: const Color(0xFFF8F7F4),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: const BorderSide(color: kCardBorder),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: const BorderSide(color: kCardBorder),
              ),
            ),
          ),
          const SizedBox(height: 10),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: StudioCatalog.quickPromptChips.map((chip) {
                return Padding(
                  padding: const EdgeInsets.only(right: 6),
                  child: ActionChip(
                    label: Text(chip, style: const TextStyle(fontSize: 11, color: kInk)),
                    backgroundColor: const Color(0xFFF8F7F4),
                    side: const BorderSide(color: kCardBorder),
                    visualDensity: VisualDensity.compact,
                    onPressed: () {
                      _state.appendQuickPromptChip(chip);
                      _promptCtrl.text = _state.aiPrompt;
                    },
                  ),
                );
              }).toList(),
            ),
          ),
          if (_state.aiPrompt.trim().isNotEmpty && summaryTokens.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
              decoration: BoxDecoration(
                color: const Color(0xFFEEF2FF),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Text(
                'Detected cues: ${summaryTokens.join(' · ')}',
                style: const TextStyle(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: kIndigo,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildAiBackdropAndPosesCard() {
    return StudioCard(
      title: '3. Background & Postures',
      badge: '${_state.selectedPoseIds.length} poses',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Target Background',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kInk),
          ),
          const SizedBox(height: 8),
          BackgroundSelectorRow(
            selectedId: _state.backgroundId,
            hasCustomImage: _state.customBgDataUrl.isNotEmpty,
            onSelect: _state.setBackgroundId,
            onPickCustomBackground: _pickCustomBackground,
          ),
          const SizedBox(height: 12),
          PostureMultiSelector(
            state: _state,
            onTogglePose: _state.togglePoseSelected,
            onSelectAll: _state.selectAllPoses,
          ),
          const Divider(height: 18),
          SwitchListTile(
            dense: true,
            contentPadding: EdgeInsets.zero,
            title: const Text(
              'Use 3D Mannequin Posture Guide',
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kInk),
            ),
            subtitle: const Text(
              'Renders a clean 3D pose silhouette to lock body posture & framing',
              style: TextStyle(fontSize: 11, color: kMuted),
            ),
            value: _state.useMannequinPoseGuide,
            onChanged: (v) => _state.updateAiSettings(usePoseGuide: v),
          ),
        ],
      ),
    );
  }

  Widget _buildAiReferencesDrawer() {
    final providerInfo = StudioCatalog.providerById(_state.aiProvider);
    final modelBytes = decodeDataUrlBytes(_state.aiModelDataUrl);
    final bgBytes = decodeDataUrlBytes(_state.aiBgDataUrl);

    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: const BorderSide(color: kCardBorder),
      ),
      clipBehavior: Clip.antiAlias,
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          title: const Text(
            'Model Photo, Custom Backdrop & AI Engine',
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: kInk),
          ),
          subtitle: Text(
            '${providerInfo.name} · ${_state.serverStatus.summaryLabel()}',
            style: const TextStyle(fontSize: 11, color: kMuted),
          ),
          childrenPadding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
          children: [
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _pickAiModelReference,
                    icon: const Icon(Icons.person_outline, size: 17),
                    label: Text(modelBytes != null ? 'Change Model' : 'Model Photo'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: _pickAiBackgroundReference,
                    icon: const Icon(Icons.landscape_outlined, size: 17),
                    label: Text(bgBytes != null ? 'Change Scene' : 'Scene Photo'),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              children: StudioCatalog.idmSampleModels.map((sample) {
                return ActionChip(
                  label: Text(sample.key, style: const TextStyle(fontSize: 11)),
                  visualDensity: VisualDensity.compact,
                  onPressed: () => _loadIdmSample(sample.value),
                );
              }).toList(),
            ),
            if (modelBytes != null || bgBytes != null) ...[
              const SizedBox(height: 10),
              Row(
                children: [
                  if (modelBytes != null)
                    Expanded(
                      child: ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        leading: ClipRRect(
                          borderRadius: BorderRadius.circular(8),
                          child: Image.memory(modelBytes, width: 42, height: 42, fit: BoxFit.cover),
                        ),
                        title: const Text('Model Ref', style: TextStyle(fontSize: 12)),
                        trailing: IconButton(
                          icon: const Icon(Icons.close, size: 16),
                          onPressed: () => _state.setAiModelImage('', filename: ''),
                        ),
                      ),
                    ),
                  if (bgBytes != null)
                    Expanded(
                      child: ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        leading: ClipRRect(
                          borderRadius: BorderRadius.circular(8),
                          child: Image.memory(bgBytes, width: 42, height: 42, fit: BoxFit.cover),
                        ),
                        title: const Text('Scene Ref', style: TextStyle(fontSize: 12)),
                        trailing: IconButton(
                          icon: const Icon(Icons.close, size: 16),
                          onPressed: () => _state.setAiBgImage('', filename: ''),
                        ),
                      ),
                    ),
                ],
              ),
            ],
            const Divider(height: 18),
            DropdownButtonFormField<String>(
              initialValue: _state.aiProvider,
              decoration: const InputDecoration(labelText: 'AI Engine Provider', isDense: true),
              items: StudioCatalog.aiProviders
                  .map((p) => DropdownMenuItem(value: p.id, child: Text(p.name)))
                  .toList(),
              onChanged: (val) {
                if (val != null) _state.setAiProvider(val);
              },
            ),
            const SizedBox(height: 10),
            TextFormField(
              key: ValueKey('api_key_${_state.aiProvider}'),
              initialValue: _state.aiApiKey,
              obscureText: true,
              decoration: InputDecoration(
                labelText: providerInfo.needsClientKey
                    ? '${providerInfo.name} API Key'
                    : 'Optional Token (if not set on server.py)',
                isDense: true,
              ),
              onChanged: (val) => _state.updateAiSettings(apiKey: val),
            ),
            if (_state.aiProvider == 'custom') ...[
              const SizedBox(height: 10),
              TextFormField(
                initialValue: _state.customEndpoint,
                decoration: const InputDecoration(
                  labelText: 'Custom REST Endpoint URL',
                  hintText: 'https://your-gpu-host/tryon',
                  isDense: true,
                ),
                onChanged: (val) => _state.updateAiSettings(customEndpoint: val),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildAiGenerateButton() {
    final count = _state.selectedPoseIds.length;
    return FilledButton.icon(
      onPressed: _state.isGenerating ? null : _generateAiShots,
      style: FilledButton.styleFrom(
        backgroundColor: kIndigo,
        padding: const EdgeInsets.symmetric(vertical: 15),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
      icon: _state.isGenerating
          ? const SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
            )
          : const Icon(Icons.auto_awesome, size: 18),
      label: Text(
        _state.isGenerating ? 'Generating AI Shoot…' : 'Generate AI Try-On Images ($count)',
        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
      ),
    );
  }
}

class _ModeTabButton extends StatelessWidget {
  const _ModeTabButton({
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
    this.accentColor = kInk,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;
  final Color accentColor;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 170),
        padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 10),
        decoration: BoxDecoration(
          color: selected ? accentColor : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(icon, size: 16, color: selected ? Colors.white : kInk),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                  color: selected ? Colors.white : kInk,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _StatusBanner extends StatelessWidget {
  const _StatusBanner({required this.text, required this.isError});
  final String text;
  final bool isError;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: isError ? const Color(0xFFFEF2F2) : const Color(0xFFECFDF5),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: isError ? const Color(0xFFFECACA) : const Color(0xFFA7F3D0),
        ),
      ),
      child: Row(
        children: [
          Icon(
            isError ? Icons.error_outline : Icons.check_circle_outline,
            size: 17,
            color: isError ? const Color(0xFFB91C1C) : const Color(0xFF047857),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: isError ? const Color(0xFF991B1B) : const Color(0xFF065F46),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
