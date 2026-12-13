import 'package:web/web.dart' as web;
import '../models/studio_state.dart';

Future<String> saveGeneratedShotImpl(GeneratedShot shot) async {
  final cleanName = shot.filename.replaceAll(RegExp(r'[^a-zA-Z0-9_.-]'), '_');
  final anchor = web.HTMLAnchorElement()
    ..href = shot.dataUrl
    ..download = cleanName;
  anchor.click();
  return 'Downloaded $cleanName in browser.';
}
