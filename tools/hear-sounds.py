#!/usr/bin/env python3
"""Listens to the finished sound effects and names the animals in them.

    python3 tools/hear-sounds.py             every effect, only what is suspicious
    python3 tools/hear-sounds.py hurt mg     these effects, with what it hears in each take

A sound generator takes words literally ("he ducks into a doorway" is a duck) and mixes up
voices: a gorilla that barks, a scientist who caws. The recogniser knows 527 everyday sounds
(AudioSet) and cannot be talked into an answer. It is no judge of taste: listen as well.

Needs ffmpeg, torch and transformers; fetches the recogniser (350 MB) the first time.
"""
import glob, json, os, struct, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import torch
from transformers import ASTFeatureExtractor, ASTForAudioClassification

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL = 'MIT/ast-finetuned-audioset-10-10-0.4593'
SURE = 0.12                          # the barking gorilla had 0.14 to 0.70
FINE = {'frogCroak': 'Frog Croak Animal', 'owlHoot': 'Owl Hoot Bird Coo Animal', 'batChitter': 'Mouse Animal', 'gorillaHurt': 'Roar',
        'chopperFlyover': 'Purr Cat Animal', 'mgOverheat': 'Hiss', 'windHowl': 'Whale vocalization Howl', 'grappleReel': 'Rattle'}
ANIMALS = {'Animal', 'Domestic animals, pets', 'Dog', 'Bark', 'Yip', 'Howl', 'Bow-wow', 'Growling', 'Whimper (dog)', 'Cat', 'Purr',
           'Meow', 'Hiss', 'Caterwaul', 'Livestock, farm animals, working animals', 'Horse', 'Neigh, whinny', 'Cattle, bovinae', 'Moo',
           'Pig', 'Oink', 'Goat', 'Bleat', 'Sheep', 'Fowl', 'Chicken, rooster', 'Cluck', 'Crowing, cock-a-doodle-doo', 'Turkey', 'Gobble',
           'Duck', 'Quack', 'Goose', 'Honk', 'Wild animals', 'Roaring cats (lions, tigers)', 'Roar', 'Bird', 'Bird vocalization, bird call, bird song',
           'Chirp, tweet', 'Squawk', 'Pigeon, dove', 'Coo', 'Crow', 'Caw', 'Owl', 'Hoot', 'Canidae, dogs, wolves', 'Rodents, rats, mice', 'Mouse',
           'Frog', 'Croak', 'Snake', 'Rattle', 'Whale vocalization'}


def takes(only):
    for path in sorted(glob.glob(os.path.join(HERE, '..', 'assets', 'sfx', '*.bank'))):
        data = open(path, 'rb').read(); head = struct.unpack('<I', data[:4])[0]
        for name, places in json.loads(data[4:4 + head]).items():
            if only and name not in only: continue
            for i, (at, size, _) in enumerate(places): yield name, i + 1, data[4 + head + at:4 + head + at + size]


def sound(mp3):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', '-', '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'], input=mp3, capture_output=True, check=True).stdout
    x = np.frombuffer(raw, np.float32); x = np.concatenate([x / max(np.abs(x).max(), 1e-6) * 0.6, np.zeros(6400, np.float32)])
    return np.tile(x, int(np.ceil(96000 / len(x))))[:160000]          # a short one again and again, as in the game


only = set(sys.argv[1:]); todo = list(takes(only))
if not todo: sys.exit('no such effect')
place = 'mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu'
prepare, net = ASTFeatureExtractor.from_pretrained(MODEL), ASTForAudioClassification.from_pretrained(MODEL).eval().to(place)
names = [net.config.id2label[i] for i in range(net.config.num_labels)]; animals = [i for i, n in enumerate(names) if n in ANIMALS]
found = 0
for k in range(0, len(todo), 12):
    part = todo[k:k + 12]
    with ThreadPoolExecutor(4) as pool: heard = prepare(list(pool.map(lambda t: sound(t[2]), part)), sampling_rate=16000, return_tensors='pt')
    with torch.no_grad(): sure = torch.sigmoid(net(heard.input_values.to(place)).logits).cpu().numpy()
    for (name, i, _), p in zip(part, sure):
        wrong = max(p[j] for j in animals if names[j] not in FINE.get(name, '')) > SURE; found += wrong
        if only or wrong: print(f"{'WRONG? ' if wrong else ''}{name} {i}: " + ', '.join(f'{names[j]} {p[j]:.2f}' for j in p.argsort()[::-1][:4]))
print(f'{len(todo)} takes, {found} with an animal that does not belong there')
