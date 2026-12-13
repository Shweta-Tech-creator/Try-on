import 'package:flutter/material.dart';
import '../models/studio_state.dart';
import 'save_image_helper.dart';

/// Displays generated try-on images across Non-AI 3D snapshots and AI renders.
class GeneratedResultsSection extends StatelessWidget {
  const GeneratedResultsSection({
    super.key,
    required this.shots,
    required this.onClear,
  });

  final List<GeneratedShot> shots;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFE4E0D9)),
      ),
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Generated Lookbook',
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFF181A20),
                  ),
                ),
              ),
              Text(
                '${shots.length} ${shots.length == 1 ? 'image' : 'images'}',
                style: const TextStyle(
                  fontSize: 12,
                  color: Color(0xFF6B7280),
                  fontWeight: FontWeight.w500,
                ),
              ),
              if (shots.isNotEmpty) ...[
                const SizedBox(width: 8),
                TextButton(
                  onPressed: onClear,
                  style: TextButton.styleFrom(
                    foregroundColor: const Color(0xFF6B7280),
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    minimumSize: Size.zero,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  child: const Text('Clear', style: TextStyle(fontSize: 12)),
                ),
              ],
            ],
          ),
          const SizedBox(height: 12),
          if (shots.isEmpty)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(vertical: 26, horizontal: 16),
              decoration: BoxDecoration(
                color: const Color(0xFFF8F7F4),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFE9E5DD)),
              ),
              child: const Column(
                children: [
                  Icon(Icons.collections_outlined, size: 28, color: Color(0xFF9CA3AF)),
                  SizedBox(height: 8),
                  Text(
                    'No exported images yet',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: Color(0xFF4B5563),
                    ),
                  ),
                  SizedBox(height: 2),
                  Text(
                    'Select one or multiple postures above and tap Generate to build your product shoot.',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: Color(0xFF6B7280)),
                  ),
                ],
              ),
            )
          else
            GridView.builder(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              itemCount: shots.length,
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 2,
                mainAxisSpacing: 10,
                crossAxisSpacing: 10,
                childAspectRatio: 0.72,
              ),
              itemBuilder: (context, index) {
                final shot = shots[index];
                return InkWell(
                  onTap: () => showShotPreviewDialog(context, shot),
                  borderRadius: BorderRadius.circular(12),
                  child: Container(
                    decoration: BoxDecoration(
                      color: const Color(0xFFF8F7F4),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xFFE4E0D9)),
                    ),
                    clipBehavior: Clip.antiAlias,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Expanded(
                          child: Stack(
                            fit: StackFit.expand,
                            children: [
                              ShotImageWidget(shot: shot, fit: BoxFit.cover),
                              Positioned(
                                top: 6,
                                left: 6,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                                  decoration: BoxDecoration(
                                    color: shot.mode == StudioMode.ai
                                        ? const Color(0xFF4F46E5)
                                        : const Color(0xFF181A20),
                                    borderRadius: BorderRadius.circular(6),
                                  ),
                                  child: Text(
                                    shot.mode == StudioMode.ai ? 'AI' : '3D',
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontSize: 10,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                        Padding(
                          padding: const EdgeInsets.all(8),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                shot.poseName,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w700,
                                  color: Color(0xFF181A20),
                                ),
                              ),
                              const SizedBox(height: 2),
                              Text(
                                '${shot.width}×${shot.height}',
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: Color(0xFF6B7280),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
        ],
      ),
    );
  }
}

class ShotImageWidget extends StatelessWidget {
  const ShotImageWidget({
    super.key,
    required this.shot,
    this.showMask = false,
    this.fit = BoxFit.contain,
  });

  final GeneratedShot shot;
  final bool showMask;
  final BoxFit fit;

  @override
  Widget build(BuildContext context) {
    final activeBytes = showMask && shot.maskedBytes != null ? shot.maskedBytes! : shot.bytes;
    if (activeBytes != null) {
      return Image.memory(activeBytes, fit: fit, gaplessPlayback: true);
    }
    final activeUrl = showMask && shot.maskedDataUrl.isNotEmpty ? shot.maskedDataUrl : shot.dataUrl;
    if (activeUrl.startsWith('http://') || activeUrl.startsWith('https://')) {
      return Image.network(activeUrl, fit: fit);
    }
    return const Center(
      child: Icon(Icons.broken_image_outlined, size: 32, color: Color(0xFF9CA3AF)),
    );
  }
}

Future<void> showShotPreviewDialog(BuildContext context, GeneratedShot shot) {
  return showDialog<void>(
    context: context,
    builder: (ctx) => _ShotPreviewDialog(shot: shot),
  );
}

class _ShotPreviewDialog extends StatefulWidget {
  const _ShotPreviewDialog({required this.shot});
  final GeneratedShot shot;

  @override
  State<_ShotPreviewDialog> createState() => _ShotPreviewDialogState();
}

class _ShotPreviewDialogState extends State<_ShotPreviewDialog> {
  bool _showMask = false;
  String _savedNote = '';

  Future<void> _saveToTempStorage() async {
    try {
      final msg = await saveGeneratedShot(widget.shot);
      if (!mounted) return;
      setState(() => _savedNote = msg);
    } catch (e) {
      if (!mounted) return;
      setState(() => _savedNote = 'Could not save image: $e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasMask = widget.shot.maskedBytes != null || widget.shot.maskedDataUrl.isNotEmpty;

    return Dialog(
      insetPadding: const EdgeInsets.all(14),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      backgroundColor: Colors.white,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.85,
          maxWidth: 540,
        ),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.shot.poseName,
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: Color(0xFF181A20),
                          ),
                        ),
                        Text(
                          widget.shot.filename,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 11, color: Color(0xFF6B7280)),
                        ),
                      ],
                    ),
                  ),
                  if (hasMask)
                    TextButton(
                      onPressed: () => setState(() => _showMask = !_showMask),
                      child: Text(_showMask ? 'View Output' : 'View Mask'),
                    ),
                  TextButton(
                    onPressed: _saveToTempStorage,
                    child: const Text('Save PNG'),
                  ),
                  IconButton(
                    onPressed: () => Navigator.of(context).pop(),
                    icon: const Icon(Icons.close),
                    tooltip: 'Close',
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Flexible(
                child: Container(
                  decoration: BoxDecoration(
                    color: const Color(0xFFF4F2EF),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  clipBehavior: Clip.antiAlias,
                  child: InteractiveViewer(
                    minScale: 0.8,
                    maxScale: 4.0,
                    child: ShotImageWidget(
                      shot: widget.shot,
                      showMask: _showMask,
                      fit: BoxFit.contain,
                    ),
                  ),
                ),
              ),
              if (_savedNote.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  _savedNote,
                  style: const TextStyle(fontSize: 11, color: Color(0xFF047857)),
                ),
              ],
              if (widget.shot.prompt.isNotEmpty) ...[
                const SizedBox(height: 8),
                Container(
                  constraints: const BoxConstraints(maxHeight: 110),
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF8F7F4),
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: const Color(0xFFE4E0D9)),
                  ),
                  child: SingleChildScrollView(
                    child: Text(
                      widget.shot.prompt,
                      style: const TextStyle(fontSize: 11, color: Color(0xFF374151), height: 1.35),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
