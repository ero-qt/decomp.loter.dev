import { testEngine } from '#contract/conformance';
import { fixture } from './fixture';
import { useGameMakerEngine } from './testing';

const connect = useGameMakerEngine();

testEngine('gamemaker engine', connect, fixture, 60000);
