import type { PlayerAction } from '../../types.ts';
import type { VideoPlayerSyncStrategy } from './strategy.ts';

const ignore = () => {};

class DefaultVideoPlayerSyncStrategy implements VideoPlayerSyncStrategy {
	ignoredSeekActions(): PlayerAction[] {
		return ['seek'];
	}

	handleSeek(video: HTMLVideoElement, progress: number) {
		video.currentTime = progress;
	}

	handlePlay(video: HTMLVideoElement): void {
		video.play().catch(ignore);
	}

	handlePause(video: HTMLVideoElement): void {
		video.pause();
	}
}

export { DefaultVideoPlayerSyncStrategy };
