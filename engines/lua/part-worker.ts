import { serveParts } from '../shared/part-worker';
import { loadDecompiler } from './decompiler';

void serveParts(self, loadDecompiler);
