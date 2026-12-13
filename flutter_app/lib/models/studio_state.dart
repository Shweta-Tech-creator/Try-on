import 'dart:convert';
import 'package:flutter/foundation.dart';

/// Top-level studio mode matching the Web Studio's two tracks.
enum StudioMode {
  nonAi,
  ai,
}

/// Product upload mode shared between Non-AI and AI workflows.
enum UploadKind {
  clothing,
  fabric,
}

/// Decodes a `data:<mime>;base64,<payload>` string into raw bytes, or returns null.
Uint8List? decodeDataUrlBytes(String? dataUrl) {
  if (dataUrl == null || dataUrl.isEmpty) return null;
  final comma = dataUrl.indexOf(',');
  if (comma <= 0 || !dataUrl.startsWith('data:')) return null;
  final header = dataUrl.substring(0, comma).toLowerCase();
  if (!header.contains(';base64')) return null;
  try {
    return base64Decode(dataUrl.substring(comma + 1).replaceAll(RegExp(r'\s+'), ''));
  } catch (_) {
    return null;
  }
}

/// Encodes raw bytes and MIME type into a `data:<mime>;base64,...` URI string.
String encodeDataUrl(Uint8List bytes, {String mimeType = 'image/png'}) {
  return 'data:$mimeType;base64,${base64Encode(bytes)}';
}

/// Normalizes a user-supplied server base URL (ensures scheme and no trailing slash).
String normalizeServerUrl(String raw) {
  var cleaned = raw.trim();
  if (cleaned.isEmpty) return 'http://localhost:8090';
  if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) {
    cleaned = 'http://$cleaned';
  }
  while (cleaned.endsWith('/')) {
    cleaned = cleaned.substring(0, cleaned.length - 1);
  }
  return cleaned;
}

class GarmentCategory {
  const GarmentCategory({
    required this.id,
    required this.label,
    required this.slot,
    required this.isTopCategory,
  });

  final String id;
  final String label;
  final String slot;
  final bool isTopCategory;
}

class StudioPose {
  const StudioPose({
    required this.id,
    required this.name,
    required this.shortLabel,
    required this.description,
    required this.aiInstruction,
  });

  final String id;
  final String name;
  final String shortLabel;
  final String description;
  final String aiInstruction;
}

class StudioBackground {
  const StudioBackground({
    required this.id,
    required this.name,
    required this.swatchColorValue,
  });

  final String id;
  final String name;
  final int swatchColorValue;
}

class AiProviderOption {
  const AiProviderOption({
    required this.id,
    required this.name,
    required this.needsClientKey,
    this.defaultModel = '',
  });

  final String id;
  final String name;
  final bool needsClientKey;
  final String defaultModel;
}

class StudioCatalog {
  static const List<GarmentCategory> categories = [
    GarmentCategory(id: 'tshirt', label: 'T-shirt', slot: 'top', isTopCategory: true),
    GarmentCategory(id: 'shirt', label: 'Shirt', slot: 'top', isTopCategory: true),
    GarmentCategory(id: 'hoodie', label: 'Hoodie', slot: 'top', isTopCategory: true),
    GarmentCategory(id: 'jacket', label: 'Jacket', slot: 'top', isTopCategory: true),
    GarmentCategory(id: 'dress', label: 'Dress', slot: 'full', isTopCategory: false),
    GarmentCategory(id: 'pants', label: 'Pants / Trousers', slot: 'bottom', isTopCategory: false),
    GarmentCategory(id: 'jeans', label: 'Jeans', slot: 'bottom', isTopCategory: false),
    GarmentCategory(id: 'skirt', label: 'Skirt', slot: 'bottom', isTopCategory: false),
    GarmentCategory(id: 'shorts', label: 'Shorts', slot: 'bottom', isTopCategory: false),
    GarmentCategory(id: 'other', label: 'Other', slot: 'top', isTopCategory: true),
  ];

  static GarmentCategory categoryById(String id) {
    return categories.firstWhere(
      (c) => c.id == id,
      orElse: () => categories.first,
    );
  }

  static const List<MapEntry<String, String>> mannequinGenders = [
    MapEntry('female', 'Female Model'),
    MapEntry('male', 'Male Model'),
  ];

  static const List<MapEntry<String, String>> mannequinSizes = [
    MapEntry('S', 'Size S'),
    MapEntry('L', 'Size L'),
  ];

  static const List<MapEntry<String, String>> mannequinFinishes = [
    MapEntry('original', 'Realistic Skin'),
    MapEntry('ivory', 'Matte Ivory'),
    MapEntry('stone', 'Warm Stone'),
    MapEntry('charcoal', 'Studio Charcoal'),
  ];

  static const List<MapEntry<String, String>> fabricFinishes = [
    MapEntry('cotton', 'Matte Cotton'),
    MapEntry('poplin', 'Crisp Poplin'),
    MapEntry('denim', 'Twill / Denim'),
    MapEntry('fleece', 'Soft Fleece'),
    MapEntry('twill', 'Structured Twill'),
    MapEntry('crepe', 'Draped Crepe'),
    MapEntry('satin', 'Satin Sheen'),
    MapEntry('leather', 'Smooth Leather'),
  ];

  static const List<StudioPose> poses = [
    StudioPose(
      id: 'front_standing',
      name: 'Front Standing',
      shortLabel: 'Front',
      description: 'Symmetrical studio front view',
      aiInstruction: 'full-body front-facing standing studio posture, relaxed shoulders, weight evenly balanced, looking directly at camera',
    ),
    StudioPose(
      id: 'side_view',
      name: 'Side View',
      shortLabel: 'Side',
      description: '90° profile silhouette view',
      aiInstruction: 'full-body 90-degree side profile standing posture showing garment silhouette and side drape',
    ),
    StudioPose(
      id: 'back_view',
      name: 'Back View',
      shortLabel: 'Back',
      description: 'Full rear construction view',
      aiInstruction: 'full-body rear back-facing posture showing the back construction, seams, and fit of the garment',
    ),
    StudioPose(
      id: 'walking',
      name: 'Walking Pose',
      shortLabel: 'Walking',
      description: 'Dynamic runway stride',
      aiInstruction: 'dynamic full-body fashion runway walking posture mid-stride with natural arm swing and natural cloth movement',
    ),
    StudioPose(
      id: 'hand_on_hip',
      name: 'Hand-on-Hip Pose',
      shortLabel: 'Hand on Hip',
      description: 'Editorial lookbook pose',
      aiInstruction: 'editorial lookbook three-quarter standing posture with one hand resting naturally on the hip',
    ),
  ];

  static StudioPose poseById(String id) {
    return poses.firstWhere((p) => p.id == id, orElse: () => poses.first);
  }

  static const List<StudioBackground> backgrounds = [
    StudioBackground(id: 'white_studio', name: 'White Studio', swatchColorValue: 0xFFF8F9FB),
    StudioBackground(id: 'grey_studio', name: 'Grey Studio', swatchColorValue: 0xFFCFD3DB),
    StudioBackground(id: 'fashion_studio', name: 'Fashion Studio', swatchColorValue: 0xFFE7DDD3),
    StudioBackground(id: 'showroom', name: 'Showroom', swatchColorValue: 0xFFDDD7CF),
    StudioBackground(id: 'outdoor', name: 'Outdoor', swatchColorValue: 0xFFCFE1EC),
    StudioBackground(id: 'custom', name: 'Custom Image', swatchColorValue: 0xFFECEFF5),
  ];

  static StudioBackground backgroundById(String id) {
    return backgrounds.firstWhere((b) => b.id == id, orElse: () => backgrounds.first);
  }

  static const List<AiProviderOption> aiProviders = [
    AiProviderOption(id: 'proxy', name: 'Auto (Server Proxy)', needsClientKey: false),
    AiProviderOption(id: 'idm_vton', name: 'IDM-VTON (Hugging Face)', needsClientKey: false, defaultModel: 'yisol/IDM-VTON'),
    AiProviderOption(id: 'idm_vton_replicate', name: 'IDM-VTON (Replicate)', needsClientKey: false, defaultModel: 'cuuupid/idm-vton'),
    AiProviderOption(id: 'gemini', name: 'Google Gemini Image', needsClientKey: true, defaultModel: 'gemini-2.5-flash-image'),
    AiProviderOption(id: 'openai', name: 'OpenAI Image Edits', needsClientKey: true, defaultModel: 'gpt-image-2.6-sunburst'),
    AiProviderOption(id: 'custom', name: 'Custom REST Endpoint', needsClientKey: false),
  ];

  static AiProviderOption providerById(String id) {
    return aiProviders.firstWhere((p) => p.id == id, orElse: () => aiProviders.first);
  }

  static const List<String> quickPromptChips = [
    'On female fashion model',
    'On male fashion model',
    'In clean white studio',
    'On outdoor city street',
    'In warm editorial studio',
    'With indigo jeans',
  ];

  static const List<MapEntry<String, String>> idmSampleModels = [
    MapEntry('Model 1', '00034_00.jpg'),
    MapEntry('Model 2', '00035_00.jpg'),
    MapEntry('Model 3', '00055_00.jpg'),
  ];

  static const Map<String, String> idmGarmentDescriptions = {
    'tshirt': 'short sleeve crew neck t-shirt',
    'shirt': 'long sleeve button-down shirt',
    'hoodie': 'long sleeve pullover hoodie',
    'jacket': 'tailored outerwear jacket',
    'dress': 'full-length dress',
    'pants': 'tailored long trousers pants',
    'jeans': 'denim jeans',
    'skirt': 'skirt',
    'shorts': 'casual shorts',
    'other': 'clothing garment',
  };
}

class EnhanceSettings {
  EnhanceSettings({
    this.removeBackground = true,
    this.removeInnerCutouts = false,
    this.autoCrop = true,
    // Pixel-faithful defaults: keep the uploaded photo's exact colours.
    this.autoEnhance = false,
    this.bgTolerance = 30,
    this.brightness = 0,
    this.contrast = 0,
    this.sharpen = 0,
    this.topCropRatio = 0,
  });

  bool removeBackground;
  bool removeInnerCutouts;
  bool autoCrop;
  bool autoEnhance;
  int bgTolerance;
  int brightness;
  int contrast;
  int sharpen;
  double topCropRatio;

  Map<String, dynamic> toJson() => {
        'removeBackground': removeBackground,
        'removeInnerCutouts': removeInnerCutouts,
        'autoCrop': autoCrop,
        'autoEnhance': autoEnhance,
        'bgTolerance': bgTolerance,
        'brightness': brightness,
        'contrast': contrast,
        'sharpen': sharpen,
        'topCropRatio': topCropRatio,
      };
}

class CutOverrideState {
  CutOverrideState({
    this.hemStyle = 'auto',
    this.sleeveStyle = 'auto',
    this.neckStyle = 'auto',
    this.fitStyle = 'auto',
    this.bottomLength = 'auto',
  });

  String hemStyle;
  String sleeveStyle;
  String neckStyle;
  String fitStyle;
  String bottomLength;

  void resetToAuto() {
    hemStyle = 'auto';
    sleeveStyle = 'auto';
    neckStyle = 'auto';
    fitStyle = 'auto';
    bottomLength = 'auto';
  }

  Map<String, dynamic> toJson() => {
        'hemStyle': hemStyle,
        'sleeveStyle': sleeveStyle,
        'neckStyle': neckStyle,
        'fitStyle': fitStyle,
        'bottomLength': bottomLength,
      };
}

class TexMapSettings {
  TexMapSettings({
    this.mappingStyle = 'smart',
    this.finish = 'cotton',
    this.texZoom = 1.0,
    this.mirrorBack = false,
    this.tileScale = 2.6,
    this.fabricRotation = 0,
  });

  String mappingStyle;
  String finish;
  double texZoom;
  bool mirrorBack;
  double tileScale;
  int fabricRotation;

  Map<String, dynamic> toJson() => {
        'mappingStyle': mappingStyle,
        'finish': finish,
        'texZoom': texZoom,
        'mirrorBack': mirrorBack,
        'tileScale': tileScale,
        'fabricRotation': fabricRotation,
      };
}

class ServerAiStatus {
  const ServerAiStatus({
    this.reachable = false,
    this.gemini = false,
    this.openai = false,
    this.hf = false,
    this.replicate = false,
    this.custom = false,
    this.checkedAt,
    this.errorMessage = '',
  });

  final bool reachable;
  final bool gemini;
  final bool openai;
  final bool hf;
  final bool replicate;
  final bool custom;
  final DateTime? checkedAt;
  final String errorMessage;

  bool get anyServerProviderReady => gemini || openai || hf || replicate || custom;

  String summaryLabel() {
    if (!reachable) return 'Server offline';
    final enabled = <String>[];
    if (gemini) enabled.add('Gemini');
    if (openai) enabled.add('OpenAI');
    if (hf) enabled.add('HF IDM-VTON');
    if (replicate) enabled.add('Replicate');
    if (custom) enabled.add('Custom');
    if (enabled.isEmpty) return 'Server online (no AI keys set)';
    return 'Ready: ${enabled.join(', ')}';
  }
}

class GeneratedShot {
  GeneratedShot({
    required this.id,
    required this.mode,
    required this.poseId,
    required this.poseName,
    required this.filename,
    required this.dataUrl,
    this.maskedDataUrl = '',
    this.mimeType = 'image/png',
    this.width = 1080,
    this.height = 1440,
    this.prompt = '',
    this.notes = '',
  }) : bytes = decodeDataUrlBytes(dataUrl),
       maskedBytes = decodeDataUrlBytes(maskedDataUrl);

  final String id;
  final StudioMode mode;
  final String poseId;
  final String poseName;
  final String filename;
  final String dataUrl;
  final String maskedDataUrl;
  final String mimeType;
  final int width;
  final int height;
  final String prompt;
  final String notes;
  final Uint8List? bytes;
  final Uint8List? maskedBytes;
}

class AiPromptDirectives {
  const AiPromptDirectives({
    this.gender,
    this.bottom,
    this.backgroundId,
    this.fullBody = false,
    required this.idmGarmentDes,
  });

  final String? gender;
  final String? bottom;
  final String? backgroundId;
  final bool fullBody;
  final String idmGarmentDes;
}

/// Builds a concise garment-only description for IDM-VTON CLIP conditioning.
String buildIdmGarmentDescription({
  UploadKind uploadKind = UploadKind.clothing,
  String category = 'tshirt',
  String userPrompt = '',
  CutOverrideState? cutOverride,
}) {
  var base = StudioCatalog.idmGarmentDescriptions[category] ??
      StudioCatalog.categoryById(category).label;

  if (uploadKind == UploadKind.clothing &&
      cutOverride != null &&
      ['tshirt', 'shirt', 'hoodie', 'jacket', 'dress', 'other'].contains(category)) {
    final sleeve = cutOverride.sleeveStyle;
    final neck = cutOverride.neckStyle;
    final hem = cutOverride.hemStyle;
    final cropPrefix = (hem == 'crop' || hem == 'micro_crop') ? 'cropped ' : '';

    if (category == 'dress') {
      final nText = ['vneck', 'scoop', 'square', 'halter', 'strapless'].contains(neck)
          ? '${neck.replaceAll('vneck', 'v-neck')} '
          : '';
      final sText = (sleeve == 'sleeveless' && neck != 'strapless')
          ? 'sleeveless '
          : sleeve == 'long'
              ? 'long sleeve '
              : '';
      final lenText = cutOverride.bottomLength != 'auto' ? '${cutOverride.bottomLength} ' : '';
      base = '$sText$nText${lenText}dress'.trim();
    } else if (sleeve == 'sleeveless' || neck == 'strapless') {
      if (neck == 'strapless') {
        base = '${cropPrefix}strapless tube top';
      } else if (neck == 'halter') {
        base = '${cropPrefix}halter neck tank top';
      } else if (neck == 'vneck') {
        base = '${cropPrefix}sleeveless v-neck tank top';
      } else if (neck == 'square') {
        base = '${cropPrefix}sleeveless square neck tank top';
      } else if (neck == 'scoop') {
        base = '${cropPrefix}sleeveless scoop neck tank top';
      } else {
        base = '${cropPrefix}sleeveless ${category == 'shirt' ? 'blouse top' : 'tank top'}';
      }
    } else if (cropPrefix.isNotEmpty) {
      final sText = sleeve == 'long'
          ? 'long sleeve '
          : sleeve == 'short'
              ? 'short sleeve '
              : '';
      base = '$cropPrefix$sText${category == 'shirt' ? 'shirt' : 'top'}'.trim();
    }
  }

  final itemPhrase = uploadKind == UploadKind.fabric ? '$base made of patterned fabric' : base;
  final custom = userPrompt.trim();
  return custom.isNotEmpty ? '$itemPhrase, $custom' : itemPhrase;
}

/// Extracts structured studio directives (gender, bottom garment, backdrop,
/// full-body framing, and clean garment description) from a user AI prompt.
AiPromptDirectives parsePromptDirectives(
  String promptText, {
  String category = 'tshirt',
  UploadKind uploadKind = UploadKind.clothing,
  CutOverrideState? cutOverride,
}) {
  final raw = promptText.trim();
  final text = raw.replaceFirst(RegExp(r'^GARMENT DESCRIPTION:\s*', caseSensitive: false), '');

  String? gender;
  final genderRe = RegExp(
    r'\b(female|woman|women|girl|lady|ladies|feminine|male|man|men|boy|boys|guy|gentleman|menswear|mens)\b',
    caseSensitive: false,
  );
  for (final m in genderRe.allMatches(text)) {
    final tok = m.group(1)!.toLowerCase();
    final isFemale = RegExp(r'^(female|woman|women|girl|lady|ladies|feminine)$').hasMatch(tok);
    gender = isFemale ? 'female' : 'male';
  }

  final safeText = text.replaceAll(RegExp(r'\bshort[\s-]*sleeved?\b', caseSensitive: false), ' ');
  String? bottom;
  if (RegExp(r'\b(shorts|short[\s-]+type|short[\s-]+pants?|half[\s-]+pants?|bermuda|cargo\s+shorts|denim\s+shorts)\b', caseSensitive: false).hasMatch(safeText) ||
      RegExp(r'\bpants?\b[^.,;]{0,20}\bshort\b', caseSensitive: false).hasMatch(safeText) ||
      RegExp(r'\bshort\b\s+(?:bottoms?|pants?|trousers?)\b', caseSensitive: false).hasMatch(safeText)) {
    bottom = 'tpl_shorts';
  } else if (RegExp(r'\bskirts?\b', caseSensitive: false).hasMatch(safeText)) {
    bottom = 'tpl_skirt';
  } else if (RegExp(r'\bflared\b', caseSensitive: false).hasMatch(safeText)) {
    bottom = 'tpl_flared_pants';
  } else if (RegExp(r'\b(trousers?|chinos?|slacks?|formal\s+pants?)\b', caseSensitive: false).hasMatch(safeText)) {
    bottom = 'tpl_pants';
  } else if (RegExp(r'\b(jeans|denim\s+pants?)\b', caseSensitive: false).hasMatch(safeText)) {
    bottom = 'tpl_jeans';
  }

  String? backgroundId;
  if (RegExp(r'\b(outdoor|outside|street|park|daylight|sunlit|city)\b', caseSensitive: false).hasMatch(text)) {
    backgroundId = 'outdoor';
  } else if (RegExp(r'\b(grey|gray)\s*(?:studio|backdrop|background)?\b', caseSensitive: false).hasMatch(text)) {
    backgroundId = 'grey_studio';
  } else if (RegExp(r'\b(showroom|gallery|interior|room)\b', caseSensitive: false).hasMatch(text)) {
    backgroundId = 'showroom';
  } else if (RegExp(r'\b(fashion\s+studio|editorial\s+studio|beige|warm\s+studio)\b', caseSensitive: false).hasMatch(text)) {
    backgroundId = 'fashion_studio';
  } else if (RegExp(r'\b(white\s+studio|clean\s+white)\b', caseSensitive: false).hasMatch(text)) {
    backgroundId = 'white_studio';
  }

  final isTop = StudioCatalog.categoryById(category).isTopCategory;
  final fullBody = !isTop ||
      bottom != null ||
      RegExp(r'\b(full[\s-]*body|head[\s-]*to[\s-]*toe|full\s+length|with\s+pants?|bottom)\b', caseSensitive: false).hasMatch(safeText);

  var cleaned = text;
  if (isTop) {
    cleaned = cleaned
        .replaceAll(RegExp(r'\b(?:and\s+)?(?:i\s+want(?:\s+the)?|wearing|paired\s+with|with)\s+(?:a\s+|the\s+)?(?:pants?|trousers?|jeans|shorts?|short[\s-]+type|skirt|bottoms?)[^,.]*', caseSensitive: false), '')
        .replaceAll(RegExp(r'\b(?:the\s+)?pant(?:s)?\s+like\s+short[\s-]*(?:type)?\b', caseSensitive: false), '');
  }
  cleaned = cleaned
      .replaceAll(RegExp(r'\b(?:give\s+me|make\s+it|put\s+on|dressed\s+on|for|on)\s+(?:a\s+)?(?:female|male|woman|women|man|men|boy|girl|guy|editorial)(?:\s+fashion)?(?:\s+model)?\b', caseSensitive: false), '')
      .replaceAll(RegExp(r'\b(?:in\s+)?(?:a\s+|an\s+)?(?:different|multiple|various|another|all)\s+pos(?:es?|tures?)\b', caseSensitive: false), '')
      .replaceAll(RegExp(r'\b(?:in\s+|with\s+)?(?:an?\s+)?(?:outdoor|street|grey\s+studio|gray\s+studio|showroom|fashion\s+studio|white\s+studio)\s*(?:background|backdrop)?\b', caseSensitive: false), '')
      .replaceAll(RegExp(r'\b(?:and|with|in|on|for)\s*$', caseSensitive: false), '')
      .replaceAll(RegExp(r'^[\s,.;:-]+|[\s,.;:-]+$'), '')
      .replaceAll(RegExp(r'\s{2,}'), ' ')
      .trim();

  if (cleaned.isEmpty) {
    cleaned = buildIdmGarmentDescription(
      uploadKind: uploadKind,
      category: category,
      cutOverride: cutOverride,
    );
  }

  return AiPromptDirectives(
    gender: gender,
    bottom: bottom,
    backgroundId: backgroundId,
    fullBody: fullBody,
    idmGarmentDes: cleaned,
  );
}

/// Builds a comprehensive multimodal AI virtual try-on prompt matching src/aiTryOn.js.
///
/// Priority: the user's prompt first (overrides every default), then 1:1 garment
/// fidelity, then hard references, then studio defaults used only where the user
/// prompt is silent.
String buildAiPrompt({
  UploadKind uploadKind = UploadKind.clothing,
  String category = 'tshirt',
  bool hasGarmentImage = true,
  bool hasModelImage = false,
  bool hasBackgroundImage = false,
  bool hasPoseGuide = false,
  String modelDesc = '',
  String backgroundId = 'white_studio',
  String userPrompt = '',
  String poseId = 'front_standing',
}) {
  final catLabel = StudioCatalog.categoryById(category).label;
  final bgName = StudioCatalog.backgroundById(backgroundId).name;
  final poseText = StudioCatalog.poseById(poseId).aiInstruction;
  final userText = userPrompt.trim();
  final hasUserText = userText.isNotEmpty;
  // The user may deliberately ask for a garment change; otherwise it is copied 1:1.
  final reproduce = hasUserText
      ? 'Unless the USER REQUEST explicitly asks to change the garment itself, reproduce'
      : 'Reproduce';

  final lines = <String>[
    'Create a photorealistic, high-resolution fashion photograph of a real person wearing the garment from the reference image.',
  ];

  if (hasUserText) {
    lines.add(
      'USER REQUEST (highest priority — follow it exactly; it overrides every default listed further below): $userText',
    );
  }

  if (hasGarmentImage) {
    if (uploadKind == UploadKind.fabric) {
      lines.add(
        'GARMENT & FABRIC: Tailor a realistic $catLabel worn by the model, made entirely from the fabric shown in the uploaded Fabric Reference image. $reproduce the fabric exactly: the same colors and shade (no hue, saturation or brightness shift), the same pattern or print with the same scale, repeat and orientation, and the same weave texture and sheen. Do not recolor, restyle or simplify the fabric. Cut and sew it with natural seams, folds and drape.',
      );
    } else {
      lines.add(
        'GARMENT FIDELITY: Dress the model in the exact $catLabel shown in the uploaded Garment Reference image. $reproduce it 1:1, as if photographing the same physical item: identical colors and shade (no hue, saturation or brightness shift); identical print, pattern, graphic, logo and text with the same placement, scale, orientation and spelling; identical fabric texture and sheen; identical construction — collar/neckline, sleeve length, cuffs, buttons, zips, pockets, seams, hem length and silhouette. Do not redesign, recolor, simplify, mirror or add anything to the garment. The reference photo may also show a hanger, mannequin, person, tag or background: transfer only the garment itself. Let it drape on the body with realistic folds, tension and shadows.',
      );
    }
  } else {
    lines.add('GARMENT: Dress the model in a tailored $catLabel matching the description${hasUserText ? ' in the USER REQUEST' : ''}.');
  }

  if (hasModelImage) {
    lines.add(
      'MODEL REFERENCE (IDM-VTON Concept): Replace only the target garment region on the person shown in the uploaded Model Reference image while preserving their exact identity, face, hair, hands, lower garments, shoes, and unmasked body proportions unchanged.${modelDesc.isNotEmpty ? ' Additional appearance guidance: $modelDesc.' : ''}',
    );
  }
  if (hasBackgroundImage) {
    lines.add(
      'BACKGROUND: Place the model naturally inside the uploaded Background Reference environment with matching ambient lighting and realistic floor shadows.',
    );
  }
  if (hasPoseGuide) {
    lines.add('Use the included 3D mannequin pose silhouette image strictly as a body posture and framing guide.');
  }

  // Studio defaults: never allowed to contradict the user's own prompt.
  if (hasUserText) {
    lines.add('DEFAULTS — apply each line below only where the USER REQUEST does not already specify it:');
  }
  if (!hasModelImage) {
    final modelClause = modelDesc.trim().isNotEmpty
        ? modelDesc.trim()
        : 'adult fashion studio model with natural proportions and realistic skin texture';
    lines.add('MODEL: $modelClause.');
  }
  if (!hasBackgroundImage) {
    lines.add(
      'BACKGROUND & LIGHTING: $bgName photography backdrop with clean editorial studio lighting and soft grounded shadows.',
    );
  }
  lines.add('POSTURE: $poseText.');
  lines.add('Ensure natural anatomy and hands, clean garment edges, no watermarks or added text, and crisp professional photo quality.');

  return lines.join('\n');
}

/// Shared ChangeNotifier state holding both Non-AI 3D Fitting and AI Prompt Studio data.
class StudioState extends ChangeNotifier {
  StudioState({String initialServerUrl = 'http://localhost:8090'})
      : _serverBaseUrl = normalizeServerUrl(initialServerUrl);

  StudioMode _mode = StudioMode.nonAi;
  UploadKind _uploadMode = UploadKind.clothing;
  String _serverBaseUrl;

  String _filename = '';
  String _originalDataUrl = '';
  String _processedDataUrl = '';
  String _dominantHex = '#1E2026';
  String _detectionConfidence = '';
  String _detectionReason = '';
  String _cutSummary = '';
  String _dims = '';

  String _category = 'tshirt';
  String _size = 'S';
  String _gender = 'female';
  String _mannequinFinish = 'original';
  String _backgroundId = 'white_studio';
  String _customBgDataUrl = '';
  String _activePoseId = 'front_standing';
  final Set<String> _selectedPoseIds = {'front_standing'};
  bool _turntable = false;

  final EnhanceSettings enhance = EnhanceSettings();
  final CutOverrideState cutOverride = CutOverrideState();
  final TexMapSettings texMap = TexMapSettings();

  String _aiPrompt = '';
  String _aiProvider = 'proxy';
  String _aiModel = '';
  String _aiApiKey = '';
  String _customEndpoint = '';
  String _aiSize = '1024x1536';
  int _aiSteps = 30;
  int _aiSeed = 42;
  bool _aiAutoMask = true;
  bool _aiAutoCrop = false;
  bool _useMannequinPoseGuide = false;
  String _aiModelDataUrl = '';
  String _aiModelFilename = '';
  String _aiBgDataUrl = '';
  String _aiBgFilename = '';

  bool _stageReady = false;
  bool _isProcessingUpload = false;
  bool _isGenerating = false;
  String _statusMessage = '';
  String _errorMessage = '';
  ServerAiStatus _serverStatus = const ServerAiStatus();
  final List<GeneratedShot> _shots = [];

  StudioMode get mode => _mode;
  UploadKind get uploadMode => _uploadMode;
  String get serverBaseUrl => _serverBaseUrl;
  String get stageUrl => '$_serverBaseUrl/fitting-room/mobile-stage.html';

  String get filename => _filename;
  String get originalDataUrl => _originalDataUrl;
  String get processedDataUrl => _processedDataUrl;
  String get dominantHex => _dominantHex;
  String get detectionConfidence => _detectionConfidence;
  String get detectionReason => _detectionReason;
  String get cutSummary => _cutSummary;
  String get dims => _dims;
  bool get hasProductUpload => _originalDataUrl.isNotEmpty || _processedDataUrl.isNotEmpty;

  String get category => _category;
  String get size => _size;
  String get gender => _gender;
  String get mannequinFinish => _mannequinFinish;
  String get backgroundId => _backgroundId;
  String get customBgDataUrl => _customBgDataUrl;
  String get activePoseId => _activePoseId;
  List<String> get selectedPoseIds {
    return StudioCatalog.poses
        .where((p) => _selectedPoseIds.contains(p.id))
        .map((p) => p.id)
        .toList();
  }

  bool isPoseSelectedForExport(String poseId) => _selectedPoseIds.contains(poseId);
  bool get turntable => _turntable;

  String get aiPrompt => _aiPrompt;
  String get aiProvider => _aiProvider;
  String get aiModel => _aiModel;
  String get aiApiKey => _aiApiKey;
  String get customEndpoint => _customEndpoint;
  String get aiSize => _aiSize;
  int get aiSteps => _aiSteps;
  int get aiSeed => _aiSeed;
  bool get aiAutoMask => _aiAutoMask;
  bool get aiAutoCrop => _aiAutoCrop;
  bool get useMannequinPoseGuide => _useMannequinPoseGuide;
  String get aiModelDataUrl => _aiModelDataUrl;
  String get aiModelFilename => _aiModelFilename;
  String get aiBgDataUrl => _aiBgDataUrl;
  String get aiBgFilename => _aiBgFilename;

  bool get stageReady => _stageReady;
  bool get isProcessingUpload => _isProcessingUpload;
  bool get isGenerating => _isGenerating;
  String get statusMessage => _statusMessage;
  String get errorMessage => _errorMessage;
  ServerAiStatus get serverStatus => _serverStatus;
  List<GeneratedShot> get shots => List.unmodifiable(_shots);

  void setMode(StudioMode next) {
    if (_mode == next) return;
    _mode = next;
    _errorMessage = '';
    notifyListeners();
  }

  void setUploadMode(UploadKind next) {
    if (_uploadMode == next) return;
    _uploadMode = next;
    enhance.removeBackground = next == UploadKind.clothing;
    enhance.autoCrop = next == UploadKind.clothing;
    notifyListeners();
  }

  void setServerBaseUrl(String rawUrl) {
    final normalized = normalizeServerUrl(rawUrl);
    if (_serverBaseUrl == normalized) return;
    _serverBaseUrl = normalized;
    _stageReady = false;
    notifyListeners();
  }

  void setStageReady(bool ready) {
    _stageReady = ready;
    notifyListeners();
  }

  void setProcessingUpload(bool busy, {String status = ''}) {
    _isProcessingUpload = busy;
    if (status.isNotEmpty) _statusMessage = status;
    if (busy) _errorMessage = '';
    notifyListeners();
  }

  void setGenerating(bool busy, {String status = ''}) {
    _isGenerating = busy;
    if (status.isNotEmpty) _statusMessage = status;
    if (busy) _errorMessage = '';
    notifyListeners();
  }

  void setServerStatus(ServerAiStatus status) {
    _serverStatus = status;
    notifyListeners();
  }

  void setError(String message) {
    _errorMessage = message;
    _isProcessingUpload = false;
    _isGenerating = false;
    notifyListeners();
  }

  void setStatus(String message) {
    _statusMessage = message;
    _errorMessage = '';
    notifyListeners();
  }

  void applyUploadProcessed({
    required String filename,
    required String originalDataUrl,
    required String processedDataUrl,
    required String dominantHex,
    required String category,
    required String uploadMode,
    required String confidence,
    required String reason,
    required String cutSummary,
    required String dims,
  }) {
    _filename = filename;
    if (originalDataUrl.isNotEmpty) _originalDataUrl = originalDataUrl;
    _processedDataUrl = processedDataUrl;
    _dominantHex = dominantHex;
    _category = category;
    _uploadMode = uploadMode == 'fabric' ? UploadKind.fabric : UploadKind.clothing;
    _detectionConfidence = confidence;
    _detectionReason = reason;
    _cutSummary = cutSummary;
    _dims = dims;
    _isProcessingUpload = false;
    _errorMessage = '';
    _statusMessage = 'Applied ${StudioCatalog.categoryById(category).label} on 3D mannequin.';
    notifyListeners();
  }

  void setCategory(String categoryId) {
    if (_category == categoryId) return;
    _category = categoryId;
    notifyListeners();
  }

  void setSize(String nextSize) {
    if (_size == nextSize) return;
    _size = nextSize;
    notifyListeners();
  }

  void setGender(String nextGender) {
    if (_gender == nextGender) return;
    _gender = nextGender;
    notifyListeners();
  }

  void setMannequinFinish(String nextFinish) {
    if (_mannequinFinish == nextFinish) return;
    _mannequinFinish = nextFinish;
    notifyListeners();
  }

  void setBackgroundId(String nextBg) {
    _backgroundId = nextBg;
    notifyListeners();
  }

  void setCustomBackground(String dataUrl) {
    _customBgDataUrl = dataUrl;
    if (dataUrl.isNotEmpty) {
      _backgroundId = 'custom';
    } else if (_backgroundId == 'custom') {
      _backgroundId = 'white_studio';
    }
    notifyListeners();
  }

  void setActivePose(String poseId) {
    _activePoseId = poseId;
    notifyListeners();
  }

  void togglePoseSelected(String poseId) {
    if (_selectedPoseIds.contains(poseId)) {
      if (_selectedPoseIds.length > 1) {
        _selectedPoseIds.remove(poseId);
      }
    } else {
      _selectedPoseIds.add(poseId);
    }
    notifyListeners();
  }

  void selectAllPoses() {
    for (final p in StudioCatalog.poses) {
      _selectedPoseIds.add(p.id);
    }
    notifyListeners();
  }

  void setTurntable(bool on) {
    _turntable = on;
    notifyListeners();
  }

  void setAiPrompt(String value) {
    _aiPrompt = value;
    notifyListeners();
  }

  void appendQuickPromptChip(String phrase) {
    final trimmed = _aiPrompt.trim();
    if (trimmed.toLowerCase().contains(phrase.toLowerCase())) return;
    _aiPrompt = trimmed.isEmpty ? phrase : '$trimmed, $phrase';
    notifyListeners();
  }

  void setAiProvider(String providerId) {
    _aiProvider = providerId;
    final opt = StudioCatalog.providerById(providerId);
    _aiModel = opt.defaultModel;
    notifyListeners();
  }

  void updateAiSettings({
    String? model,
    String? apiKey,
    String? customEndpoint,
    String? aiSize,
    int? steps,
    int? seed,
    bool? autoMask,
    bool? autoCrop,
    bool? usePoseGuide,
  }) {
    if (model != null) _aiModel = model;
    if (apiKey != null) _aiApiKey = apiKey;
    if (customEndpoint != null) _customEndpoint = customEndpoint;
    if (aiSize != null) _aiSize = aiSize;
    if (steps != null) _aiSteps = steps;
    if (seed != null) _aiSeed = seed;
    if (autoMask != null) _aiAutoMask = autoMask;
    if (autoCrop != null) _aiAutoCrop = autoCrop;
    if (usePoseGuide != null) _useMannequinPoseGuide = usePoseGuide;
    notifyListeners();
  }

  void setAiModelImage(String dataUrl, {String filename = 'model.jpg'}) {
    _aiModelDataUrl = dataUrl;
    _aiModelFilename = filename;
    notifyListeners();
  }

  void setAiBgImage(String dataUrl, {String filename = 'background.jpg'}) {
    _aiBgDataUrl = dataUrl;
    _aiBgFilename = filename;
    notifyListeners();
  }

  void addGeneratedShots(List<GeneratedShot> newShots, {bool replaceAll = false}) {
    if (replaceAll) _shots.clear();
    _shots.insertAll(0, newShots);
    _isGenerating = false;
    _errorMessage = '';
    _statusMessage = 'Generated ${newShots.length} ${newShots.length == 1 ? 'image' : 'images'}.';
    notifyListeners();
  }

  void clearShots() {
    _shots.clear();
    notifyListeners();
  }

  void resetStudio() {
    _filename = '';
    _originalDataUrl = '';
    _processedDataUrl = '';
    _detectionConfidence = '';
    _detectionReason = '';
    _cutSummary = '';
    _dims = '';
    _category = 'tshirt';
    _size = 'S';
    _gender = 'female';
    _mannequinFinish = 'original';
    _backgroundId = 'white_studio';
    _customBgDataUrl = '';
    _activePoseId = 'front_standing';
    _selectedPoseIds
      ..clear()
      ..add('front_standing');
    _turntable = false;
    cutOverride.resetToAuto();
    _errorMessage = '';
    _statusMessage = 'Studio reset.';
    notifyListeners();
  }

  /// Builds the JSON payload consumed by `MobileBridge.applyState` in `mobile-stage.js`.
  Map<String, dynamic> toBridgeStateJson() => {
        'uploadMode': _uploadMode == UploadKind.fabric ? 'fabric' : 'clothing',
        'category': _category,
        'size': _size,
        'hairStyle': _gender,
        'mannequinFinish': _mannequinFinish,
        'poseId': _activePoseId,
        'backgroundId': _backgroundId,
        if (_customBgDataUrl.isNotEmpty) 'customBgDataUrl': _customBgDataUrl,
        'enhance': enhance.toJson(),
        'cutOverride': cutOverride.toJson(),
        'texMap': texMap.toJson(),
      };
}
