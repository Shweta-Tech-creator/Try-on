import 'package:flutter/material.dart';
import '../models/studio_state.dart';

const Color kStudioBg = Color(0xFFF4F2EF);
const Color kCardBg = Colors.white;
const Color kCardBorder = Color(0xFFE4E0D9);
const Color kInk = Color(0xFF181A20);
const Color kMuted = Color(0xFF6B7280);
const Color kIndigo = Color(0xFF4F46E5);

/// Consistent bordered card container for mobile studio sections.
class StudioCard extends StatelessWidget {
  const StudioCard({
    super.key,
    required this.title,
    this.badge,
    this.trailing,
    required this.child,
  });

  final String title;
  final String? badge;
  final Widget? trailing;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: kCardBg,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(18),
        side: const BorderSide(color: kCardBorder),
      ),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    title,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: kInk,
                    ),
                  ),
                ),
                if (badge != null && badge!.isNotEmpty)
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: const Color(0xFFF4F2EF),
                      borderRadius: BorderRadius.circular(99),
                    ),
                    child: Text(
                      badge!,
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: kMuted,
                      ),
                    ),
                  ),
                ?trailing,
              ],
            ),
            const SizedBox(height: 12),
            child,
          ],
        ),
      ),
    );
  }
}

/// Shared Upload Card (Clothing / Fabric, Gallery, Camera, Sample products,
/// Original vs Processed comparison, and Category Detection + override).
class UploadAndDetectionCard extends StatelessWidget {
  const UploadAndDetectionCard({
    super.key,
    required this.state,
    required this.onPickGallery,
    required this.onPickCamera,
    required this.onLoadSample,
    required this.onUploadModeChanged,
    required this.onCategoryChanged,
  });

  final StudioState state;
  final VoidCallback onPickGallery;
  final VoidCallback onPickCamera;
  final void Function(String sampleKind) onLoadSample;
  final void Function(UploadKind nextMode) onUploadModeChanged;
  final void Function(String nextCategory) onCategoryChanged;

  @override
  Widget build(BuildContext context) {
    final originalBytes = decodeDataUrlBytes(state.originalDataUrl);
    final processedBytes = decodeDataUrlBytes(state.processedDataUrl);

    return StudioCard(
      title: '1. Upload Clothing or Fabric',
      badge: state.mode == StudioMode.nonAi ? 'Non-AI Input' : 'AI Reference',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: _SegmentButton(
                  label: 'Clothing Item',
                  selected: state.uploadMode == UploadKind.clothing,
                  onTap: () => onUploadModeChanged(UploadKind.clothing),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _SegmentButton(
                  label: 'Fabric Swatch',
                  selected: state.uploadMode == UploadKind.fabric,
                  onTap: () => onUploadModeChanged(UploadKind.fabric),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: state.isProcessingUpload ? null : onPickGallery,
                  icon: const Icon(Icons.photo_library_outlined, size: 18),
                  label: const Text('Choose Photo'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: kInk,
                    side: const BorderSide(color: kCardBorder),
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: state.isProcessingUpload ? null : onPickCamera,
                  icon: const Icon(Icons.photo_camera_outlined, size: 18),
                  label: const Text('Camera'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: kInk,
                    side: const BorderSide(color: kCardBorder),
                    padding: const EdgeInsets.symmetric(vertical: 11),
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                const Text(
                  'Try sample:',
                  style: TextStyle(fontSize: 12, color: kMuted, fontWeight: FontWeight.w500),
                ),
                const SizedBox(width: 8),
                _SampleChip(label: 'Black Tee', onTap: () => onLoadSample('tee')),
                const SizedBox(width: 6),
                _SampleChip(label: 'Jeans', onTap: () => onLoadSample('jeans')),
                const SizedBox(width: 6),
                _SampleChip(label: 'Plaid Fabric', onTap: () => onLoadSample('fabric')),
                const SizedBox(width: 6),
                _SampleChip(label: 'Jacket', onTap: () => onLoadSample('moto')),
              ],
            ),
          ),
          if (state.isProcessingUpload) ...[
            const SizedBox(height: 12),
            const LinearProgressIndicator(minHeight: 3),
          ],
          if (state.hasProductUpload) ...[
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: _PreviewBox(
                    title: 'Original',
                    bytes: originalBytes,
                    subtitle: state.filename,
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: _PreviewBox(
                    title: state.uploadMode == UploadKind.clothing ? 'Clean Cutout' : 'Tiled Swatch',
                    bytes: processedBytes,
                    subtitle: state.dims.isNotEmpty ? state.dims : state.dominantHex,
                    checkerboard: state.uploadMode == UploadKind.clothing,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            _DetectionBanner(
              confidence: state.detectionConfidence,
              reason: state.detectionReason,
              cutSummary: state.cutSummary,
            ),
          ],
          const SizedBox(height: 12),
          Row(
            children: [
              const Text(
                'Garment Category',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kInk),
              ),
              const SizedBox(width: 8),
              if (state.dominantHex.isNotEmpty && state.hasProductUpload)
                Container(
                  width: 12,
                  height: 12,
                  decoration: BoxDecoration(
                    color: _parseHexColor(state.dominantHex),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.black12),
                  ),
                ),
              const Spacer(),
              Text(
                'Override',
                style: TextStyle(fontSize: 11, color: kMuted),
              ),
            ],
          ),
          const SizedBox(height: 6),
          DropdownButtonFormField<String>(
            initialValue: state.category,
            isDense: true,
            decoration: InputDecoration(
              contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: kCardBorder),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: kCardBorder),
              ),
            ),
            items: StudioCatalog.categories
                .map((c) => DropdownMenuItem<String>(value: c.id, child: Text(c.label)))
                .toList(),
            onChanged: (val) {
              if (val != null) onCategoryChanged(val);
            },
          ),
        ],
      ),
    );
  }
}

/// Shared studio background selector with color swatches & custom photo upload.
class BackgroundSelectorRow extends StatelessWidget {
  const BackgroundSelectorRow({
    super.key,
    required this.selectedId,
    required this.hasCustomImage,
    required this.onSelect,
    required this.onPickCustomBackground,
  });

  final String selectedId;
  final bool hasCustomImage;
  final void Function(String bgId) onSelect;
  final VoidCallback onPickCustomBackground;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: StudioCatalog.backgrounds.map((bg) {
        final isSelected = selectedId == bg.id;
        return InkWell(
          onTap: bg.id == 'custom' && !hasCustomImage
              ? onPickCustomBackground
              : () => onSelect(bg.id),
          borderRadius: BorderRadius.circular(12),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
            decoration: BoxDecoration(
              color: isSelected ? kInk : const Color(0xFFF8F7F4),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: isSelected ? kInk : kCardBorder),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 14,
                  height: 14,
                  decoration: BoxDecoration(
                    color: Color(bg.swatchColorValue),
                    shape: BoxShape.circle,
                    border: Border.all(color: Colors.black26),
                  ),
                ),
                const SizedBox(width: 6),
                Text(
                  bg.name,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: isSelected ? Colors.white : kInk,
                  ),
                ),
              ],
            ),
          ),
        );
      }).toList(),
    );
  }
}

/// Multi-select posture grid shared by Non-AI export and AI batch generation.
class PostureMultiSelector extends StatelessWidget {
  const PostureMultiSelector({
    super.key,
    required this.state,
    required this.onTogglePose,
    required this.onSelectAll,
  });

  final StudioState state;
  final void Function(String poseId) onTogglePose;
  final VoidCallback onSelectAll;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Text(
              'Select Postures to Generate',
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: kInk),
            ),
            const Spacer(),
            TextButton(
              onPressed: onSelectAll,
              style: TextButton.styleFrom(
                foregroundColor: kIndigo,
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              child: const Text('Select All', style: TextStyle(fontSize: 12)),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: StudioCatalog.poses.map((pose) {
            final checked = state.isPoseSelectedForExport(pose.id);
            return FilterChip(
              selected: checked,
              label: Text(pose.name, style: const TextStyle(fontSize: 12)),
              selectedColor: const Color(0xFFEEF2FF),
              checkmarkColor: kIndigo,
              side: BorderSide(color: checked ? kIndigo : kCardBorder),
              onSelected: (_) => onTogglePose(pose.id),
            );
          }).toList(),
        ),
      ],
    );
  }
}

class _SegmentButton extends StatelessWidget {
  const _SegmentButton({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(vertical: 9),
        decoration: BoxDecoration(
          color: selected ? kInk : const Color(0xFFF4F2EF),
          borderRadius: BorderRadius.circular(10),
        ),
        alignment: Alignment.center,
        child: Text(
          label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w600,
            color: selected ? Colors.white : kInk,
          ),
        ),
      ),
    );
  }
}

class _SampleChip extends StatelessWidget {
  const _SampleChip({required this.label, required this.onTap});
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return ActionChip(
      label: Text(label, style: const TextStyle(fontSize: 12, color: kInk)),
      backgroundColor: const Color(0xFFF8F7F4),
      side: const BorderSide(color: kCardBorder),
      visualDensity: VisualDensity.compact,
      onPressed: onTap,
    );
  }
}

class _PreviewBox extends StatelessWidget {
  const _PreviewBox({
    required this.title,
    required this.bytes,
    required this.subtitle,
    this.checkerboard = false,
  });

  final String title;
  final dynamic bytes;
  final String subtitle;
  final bool checkerboard;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: checkerboard ? const Color(0xFFECEEF2) : const Color(0xFFF8F7F4),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: kCardBorder),
      ),
      child: Column(
        children: [
          SizedBox(
            height: 92,
            child: bytes != null
                ? Image.memory(bytes, fit: BoxFit.contain, gaplessPlayback: true)
                : const Center(child: Icon(Icons.image_outlined, color: kMuted)),
          ),
          const SizedBox(height: 6),
          Text(
            title,
            style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: kInk),
          ),
          Text(
            subtitle,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 10, color: kMuted),
          ),
        ],
      ),
    );
  }
}

class _DetectionBanner extends StatelessWidget {
  const _DetectionBanner({
    required this.confidence,
    required this.reason,
    required this.cutSummary,
  });

  final String confidence;
  final String reason;
  final String cutSummary;

  @override
  Widget build(BuildContext context) {
    final confLower = confidence.toLowerCase();
    final Color badgeBg = confLower == 'high'
        ? const Color(0xFFD1FAE5)
        : confLower == 'low'
            ? const Color(0xFFFEF3C7)
            : const Color(0xFFE0E7FF);
    final Color badgeFg = confLower == 'high'
        ? const Color(0xFF065F46)
        : confLower == 'low'
            ? const Color(0xFF92400E)
            : const Color(0xFF3730A3);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFFF8F7F4),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: kCardBorder),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                decoration: BoxDecoration(
                  color: badgeBg,
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Text(
                  '${confidence.isEmpty ? 'AUTO' : confidence.toUpperCase()} CONFIDENCE',
                  style: TextStyle(fontSize: 10, fontWeight: FontWeight.w700, color: badgeFg),
                ),
              ),
              if (cutSummary.isNotEmpty) ...[
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    cutSummary,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: kInk),
                  ),
                ),
              ],
            ],
          ),
          if (reason.isNotEmpty) ...[
            const SizedBox(height: 5),
            Text(
              reason,
              style: const TextStyle(fontSize: 11, color: kMuted, height: 1.35),
            ),
          ],
        ],
      ),
    );
  }
}

Color _parseHexColor(String hex) {
  final cleaned = hex.replaceFirst('#', '').trim();
  if (cleaned.length == 6) {
    final parsed = int.tryParse('FF$cleaned', radix: 16);
    if (parsed != null) return Color(parsed);
  }
  return const Color(0xFF1E2026);
}
