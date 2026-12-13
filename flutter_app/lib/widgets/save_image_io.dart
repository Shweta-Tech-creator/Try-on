import 'dart:io';
import '../models/studio_state.dart';

Future<String> saveGeneratedShotImpl(GeneratedShot shot) async {
  final bytes = shot.bytes;
  if (bytes == null) {
    return 'Remote URL image can be opened directly from the backend.';
  }
  final cleanName = shot.filename.replaceAll(RegExp(r'[^a-zA-Z0-9_.-]'), '_');
  final outFile = File('${Directory.systemTemp.path}/$cleanName');
  await outFile.writeAsBytes(bytes, flush: true);
  return 'Saved file: ${outFile.path}';
}
