import React from 'react';
import { View, StyleSheet } from 'react-native';

/**
 * Ícone geométrico vetorial sem dependência de fontes Unicode para categorias
 * de ocorrências em campo (funciona de forma idêntica em qualquer versão de Android/WebView).
 */
export function OccurrenceCategoryIcon({
  categoriaId,
  size = 14,
  color = '#045127',
}) {
  const s = Math.max(10, Math.min(28, Number(size) || 14));
  const id = String(categoriaId || '').trim();
  const t = Math.max(1.6, Math.round(s * 0.14 * 10) / 10);

  if (id === 'escada' || id === 'escadaria') {
    const stepH = Math.max(1.8, Math.round(s * 0.14 * 10) / 10);
    return (
      <View style={[styles.box, { width: s, height: s }]} accessible={false}>
        {/* 3 degraus ascendentes */}
        <View
          style={{
            position: 'absolute',
            left: Math.round(s * 0.08),
            bottom: Math.round(s * 0.14),
            width: Math.round(s * 0.34),
            height: stepH,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: Math.round(s * 0.32),
            bottom: Math.round(s * 0.14),
            width: stepH,
            height: Math.round(s * 0.32),
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: Math.round(s * 0.32),
            bottom: Math.round(s * 0.42),
            width: Math.round(s * 0.34),
            height: stepH,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: Math.round(s * 0.56),
            bottom: Math.round(s * 0.42),
            width: stepH,
            height: Math.round(s * 0.32),
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: Math.round(s * 0.56),
            bottom: Math.round(s * 0.7),
            width: Math.round(s * 0.36),
            height: stepH,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
      </View>
    );
  }

  if (id === 'rua_ingreme') {
    return (
      <View style={[styles.box, { width: s, height: s }]} accessible={false}>
        {/* Base horizontal */}
        <View
          style={{
            position: 'absolute',
            left: Math.round(s * 0.08),
            right: Math.round(s * 0.08),
            bottom: Math.round(s * 0.14),
            height: t,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
        {/* Rampa íngreme */}
        <View
          style={{
            position: 'absolute',
            left: Math.round(s * 0.06),
            bottom: Math.round(s * 0.42),
            width: Math.round(s * 0.82),
            height: t,
            borderRadius: 1,
            backgroundColor: color,
            transform: [{ rotate: '-32deg' }],
          }}
        />
        {/* Seta no topo da subida */}
        <View
          style={{
            position: 'absolute',
            right: Math.round(s * 0.1),
            top: Math.round(s * 0.14),
            width: Math.round(s * 0.28),
            height: t,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            right: Math.round(s * 0.1),
            top: Math.round(s * 0.14),
            width: t,
            height: Math.round(s * 0.28),
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
      </View>
    );
  }

  if (id === 'animais') {
    const toe = Math.max(2.2, Math.round(s * 0.18 * 10) / 10);
    return (
      <View style={[styles.box, { width: s, height: s }]} accessible={false}>
        {/* 4 dedos da pata */}
        <View style={{ position: 'absolute', left: s * 0.14, top: s * 0.3, width: toe, height: toe, borderRadius: toe / 2, backgroundColor: color }} />
        <View style={{ position: 'absolute', left: s * 0.34, top: s * 0.14, width: toe, height: toe, borderRadius: toe / 2, backgroundColor: color }} />
        <View style={{ position: 'absolute', right: s * 0.34, top: s * 0.14, width: toe, height: toe, borderRadius: toe / 2, backgroundColor: color }} />
        <View style={{ position: 'absolute', right: s * 0.14, top: s * 0.3, width: toe, height: toe, borderRadius: toe / 2, backgroundColor: color }} />
        {/* Coxim central */}
        <View
          style={{
            position: 'absolute',
            bottom: s * 0.14,
            width: s * 0.44,
            height: s * 0.34,
            borderRadius: s * 0.2,
            backgroundColor: color,
          }}
        />
      </View>
    );
  }

  if (id === 'terreno_irregular' || id === 'buracos' || id === 'calcada_inexistente') {
    const stone = Math.max(2, Math.round(s * 0.15 * 10) / 10);
    return (
      <View style={[styles.box, { width: s, height: s }]} accessible={false}>
        {/* Pedrinhas / irregularidades acima da linha */}
        <View style={{ position: 'absolute', left: s * 0.18, top: s * 0.22, width: stone, height: stone, borderRadius: stone / 2, backgroundColor: color }} />
        <View style={{ position: 'absolute', right: s * 0.2, top: s * 0.18, width: stone, height: stone, borderRadius: stone / 2, backgroundColor: color }} />
        {/* Segmentos irregulares alternados */}
        <View style={{ position: 'absolute', left: s * 0.08, bottom: s * 0.42, width: s * 0.3, height: t, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '-28deg' }] }} />
        <View style={{ position: 'absolute', left: s * 0.28, bottom: s * 0.44, width: s * 0.28, height: t, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '28deg' }] }} />
        <View style={{ position: 'absolute', left: s * 0.48, bottom: s * 0.44, width: s * 0.28, height: t, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '-28deg' }] }} />
        <View style={{ position: 'absolute', right: s * 0.08, bottom: s * 0.42, width: s * 0.26, height: t, borderRadius: 1, backgroundColor: color, transform: [{ rotate: '24deg' }] }} />
        {/* Solo base */}
        <View style={{ position: 'absolute', left: s * 0.08, right: s * 0.08, bottom: s * 0.14, height: t, borderRadius: 1, backgroundColor: color }} />
      </View>
    );
  }

  if (
    id === 'obstrucao_passagem' ||
    id === 'obra_bloqueio' ||
    id === 'alagamento' ||
    id === 'passagem_estreita' ||
    id === 'obstaculo'
  ) {
    return (
      <View style={[styles.box, { width: s, height: s }]} accessible={false}>
        <View
          style={{
            width: s * 0.84,
            height: s * 0.84,
            borderRadius: (s * 0.84) / 2,
            borderWidth: t,
            borderColor: color,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              width: s * 0.72,
              height: t,
              borderRadius: 1,
              backgroundColor: color,
              transform: [{ rotate: '-45deg' }],
            }}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.box, { width: s, height: s }]} accessible={false}>
      <View
        style={{
          width: s * 0.84,
          height: s * 0.84,
          borderRadius: (s * 0.84) / 2,
          borderWidth: t,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: t, height: s * 0.34, borderRadius: 1, backgroundColor: color, marginBottom: s * 0.07 }} />
        <View style={{ width: t, height: t, borderRadius: t / 2, backgroundColor: color }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
});
