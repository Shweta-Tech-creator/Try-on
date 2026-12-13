import '../models/studio_state.dart';
import 'save_image_io.dart' if (dart.library.js_interop) 'save_image_web.dart';

Future<String> saveGeneratedShot(GeneratedShot shot) => saveGeneratedShotImpl(shot);
