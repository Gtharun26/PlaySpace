import 'dart:ui';

import 'package:flame/components.dart';
import 'package:flame/game.dart';

/// Phase 1 Flame engine integration smoke canvas.
/// Strictly handles local rendering/animation only; server-authoritative game
/// sessions and scoring are implemented in Phase 4 on NestJS.
class PlayspaceLobbySmokeGame extends FlameGame {
  late final _BeaconComponent _beacon;

  @override
  Color backgroundColor() => const Color(0xFF0F172A);

  @override
  Future<void> onLoad() async {
    _beacon = _BeaconComponent()..position = Vector2(size.x / 2, size.y / 2);
    await add(_beacon);
  }

  @override
  void onGameResize(Vector2 size) {
    super.onGameResize(size);
    if (isLoaded) {
      _beacon.position = Vector2(size.x / 2, size.y / 2);
    }
  }
}

class _BeaconComponent extends PositionComponent {
  double _elapsed = 0;

  @override
  void update(double dt) {
    super.update(dt);
    _elapsed += dt;
  }

  @override
  void render(Canvas canvas) {
    final radius = 18 + 4 * (_elapsed % 1.0);
    final paint = Paint()
      ..color = const Color(0xFF6366F1)
      ..style = PaintingStyle.fill;
    canvas.drawCircle(Offset.zero, radius, paint);
  }
}
