import { log } from '../log.ts';
import {
	Feed,
	Observable,
	type ReadOnlyFeed,
	type Subscriber,
	type Unsubscribe,
} from './reactive.ts';

const API_ENDPOINT = 'sync-watch.taptwice.dev/api/v1';
const WS_ENDPOINT = `wss://${API_ENDPOINT}`;
const HTTP_ENDPOINT = `https://${API_ENDPOINT}`;

type ConnectionState = 'connecting' | 'open' | 'closed';

interface ResponseRoom {
	id: string;
}

interface CreateRoomResponse {
	room: ResponseRoom;
}

interface Message<TMessage, TData = null> {
	timestamp: number;
	type: TMessage;
	id: string;
	data: TData;
}

type PlayStateMessage = Message<'play_state', { state: 'playing' | 'paused'; progress: number }>;
type RequestSyncMessage = Message<'request_sync', null>;

type SyncMessage = PlayStateMessage | RequestSyncMessage;
interface MessageLogItem {
	message: SyncMessage;
	receivedAt: number;
	direction: 'incoming' | 'outgoing';
}

const logItemLimit = 10_000;

const createRoom = async (): Promise<string> => {
	try {
		const response = await fetch(`${HTTP_ENDPOINT}/create-room`, {
			method: 'POST',
		});
		const data = (await response.json()) as CreateRoomResponse;
		return data.room.id;
	} catch (error) {
		log.error('Error creating room:', error);
	}
	return '';
};

// biome-ignore lint/suspicious/noExplicitAny: This is a simple type guard, no need for generics here.
const validateMessage = (message: any): message is SyncMessage => {
	if (typeof message !== 'object' || message === null) return false;
	if (typeof message.id !== 'string') return false;
	if (typeof message.timestamp !== 'number') return false;
	if (typeof message.type !== 'string') return false;

	switch (message.type) {
		case 'play_state':
			return (
				message.data &&
				typeof message.data.state === 'string' &&
				['playing', 'paused'].includes(message.data.state) &&
				typeof message.data.progress === 'number'
			);
		case 'progress':
			return message.data && typeof message.data.progress === 'number';
		case 'request_sync':
			return message.data === null;
		default:
			return false;
	}
};

class RoomFeed implements ReadOnlyFeed<SyncMessage | null> {
	public readonly roomId: string;
	private _feed = new Feed<SyncMessage | null>(null);
	private ws: WebSocket;
	private sentMessageIds: Set<string> = new Set();
	private _connectionState = new Observable<ConnectionState>('connecting');
	private messageLog: MessageLogItem[] = [];

	get connectionState(): ReadOnlyFeed<ConnectionState> {
		return this._connectionState;
	}

	constructor(roomId: string) {
		this.roomId = roomId;
		this.ws = new WebSocket(`${WS_ENDPOINT}/subscribe?roomId=${roomId}`);
		this.ws.onopen = () => {
			this._connectionState.set('open');
			this.requestSync();
		};
		this.ws.onclose = () => {
			this._connectionState.set('closed');
		};
		this.ws.onmessage = this.onMessage.bind(this);
	}

	get latestValue(): SyncMessage | null {
		return this._feed.latestValue;
	}

	subscribe(subscriber: Subscriber<SyncMessage | null>, includeLatestValue: boolean): Unsubscribe {
		return this._feed.subscribe(subscriber, includeLatestValue);
	}

	unsubscribe(subscriber: Subscriber<SyncMessage | null>): void {
		this._feed.unsubscribe(subscriber);
	}

	private generateId(): string {
		const randomString = Math.random().toString(36).substring(2, 10);
		return `${Date.now()}-${randomString}`;
	}

	private sendMessage(message: Omit<SyncMessage, 'id' | 'timestamp'>) {
		if (this.ws.readyState !== WebSocket.OPEN) {
			log.warn('WebSocket is not open. Cannot send message:', message);
			return;
		}
		const messageId = this.generateId();
		this.sentMessageIds.add(messageId);

		const fullMessage = {
			...message,
			id: messageId,
			timestamp: Date.now(),
		} satisfies SyncMessage;
		this.logMessage(fullMessage, 'outgoing');
		this.ws.send(JSON.stringify(fullMessage));
	}

	private parseMessage(data: string): SyncMessage | null {
		try {
			const message = JSON.parse(data);
			if (validateMessage(message)) {
				return message;
			} else {
				log.warn('Received invalid message:', message);
				return null;
			}
		} catch (error) {
			log.error('Error parsing message:', error);
			return null;
		}
	}

	private onMessage(event: MessageEvent) {
		const data = this.parseMessage(event.data);
		if (!data) return;

		if (this.sentMessageIds.has(data.id)) {
			this.sentMessageIds.delete(data.id);
			return; // Ignore messages that we sent
		}

		this._feed.publish(data);
		this.logMessage(data, 'incoming');
	}

	private logMessage(message: SyncMessage, direction: 'incoming' | 'outgoing') {
		this.messageLog.push({
			message,
			receivedAt: Date.now(),
			direction,
		});
		if (this.messageLog.length > logItemLimit) {
			this.messageLog.shift();
		}
	}

	requestSync() {
		this.sendMessage({
			type: 'request_sync',
			data: null,
		});
	}

	sendState(state: 'playing' | 'paused', progress: number) {
		this.sendMessage({
			type: 'play_state',
			data: {
				state,
				progress,
			},
		});
	}

	close() {
		this.ws.close();
		this._feed.disconnect();
	}
}

export { type ConnectionState, createRoom, RoomFeed, type SyncMessage };
