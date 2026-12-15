import 'package:flame/game.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../games/playspace_lobby_smoke_game.dart';
import '../../auth/presentation/auth_controller.dart';

class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  late final PlayspaceLobbySmokeGame _smokeGame;

  @override
  void initState() {
    super.initState();
    _smokeGame = PlayspaceLobbySmokeGame();
  }

  @override
  Widget build(BuildContext context) {
    final authState = ref.watch(authControllerProvider);
    final profile = authState.profile;

    return Scaffold(
      appBar: AppBar(
        title: const Text('PLAYSPACE Lobby'),
        actions: [
          IconButton(
            tooltip: 'Sign out (this device)',
            onPressed: () =>
                ref.read(authControllerProvider.notifier).signOutLocal(),
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Card(
              child: ListTile(
                leading: const CircleAvatar(child: Icon(Icons.person)),
                title: Text(profile?.displayName ?? 'Player'),
                subtitle: Text(
                  '@${profile?.username ?? 'unknown'} • status: ${profile?.status ?? 'active'}',
                ),
              ),
            ),
            const SizedBox(height: 16),
            Text(
              'Flame Engine Foundation (Client Render Preview)',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 8),
            Expanded(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(12),
                child: GameWidget(game: _smokeGame),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
