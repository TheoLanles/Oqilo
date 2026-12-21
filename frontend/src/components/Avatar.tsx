import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { fonts, inkOn } from '../theme';

interface Props {
  name: string;
  color: string;
  avatarUrl?: string;
  size?: number;
}

export function Avatar({ name, color, avatarUrl, size = 38 }: Props) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);

  const initial = (name.trim().charAt(0) || '?').toUpperCase();
  const radius = size / 2;
  const fontSize = Math.round(size * 0.54);
  const showImage = Boolean(avatarUrl) && !failed;

  return (
    <View
      style={[
        styles.container,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: color,
        },
      ]}
    >
      <Text style={[styles.initial, { fontSize, color: inkOn(color) }]}>{initial}</Text>
      {showImage && (
        <Image
          source={{ uri: avatarUrl }}
          style={[
            styles.image,
            {
              width: size,
              height: size,
              borderRadius: radius,
            },
          ]}
          onError={() => setFailed(true)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initial: {
    fontFamily: fonts.display,
    includeFontPadding: false,
  },
  image: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
});
