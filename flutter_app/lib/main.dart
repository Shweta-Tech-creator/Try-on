import 'package:flutter/material.dart';
import 'screens/studio_home_screen.dart';
import 'widgets/studio_controls.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const VirtualTryOnApp());
}

class VirtualTryOnApp extends StatelessWidget {
  const VirtualTryOnApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Virtual Try-On Studio',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        scaffoldBackgroundColor: kStudioBg,
        colorScheme: ColorScheme.fromSeed(
          seedColor: kIndigo,
          surface: kCardBg,
        ),
      ),
      home: const StudioHomeScreen(),
    );
  }
}
