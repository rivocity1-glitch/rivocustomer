import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  Animated,
  Dimensions,
  FlatList,
  Image,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  addToCart,
  removeFromCart,
  getCart,
  subscribeCart,
} from '../../lib/cart';
import { supabase } from '../../lib/supabase';

// --- TYPES ---
interface BusinessHoursDay {
  open?: string;
  close?: string;
  closed?: boolean;
}

type BusinessHoursJSON = Record<string, BusinessHoursDay>;

interface VendorProfile {
  vendor_id: string;
  avatar_url?: string | null;
  banner_url?: string | null;
  tagline?: string | null;
  store_status?: 'open' | 'busy' | 'closed' | string | null;
  manual_override?: boolean | null;
  latitude?: number | null;
  longitude?: number | null;
  preparation_time_minutes?: number | null;
  delivery_radius_km?: number | null;
  minimum_order?: number | null;
  business_hours?: BusinessHoursJSON | string | null;
  vendors?: {
    shop_name: string;
  } | null;
}

interface Product {
  id: string;
  universal_product_id?: string | null;
  name: string;
  brand?: string | null;
  description?: string | null;
  price: number;
  variant_name?: string | null;
  mrp?: number | null;
  image_url?: string | null;
  hide_shared_image?: boolean | null;
  category_id?: string | null;
  status?: string | null;
  stock?: number | null;
  vendor_id?: string;
  weight?: string | null;
  pack_size?: string | null;
  product_variant?: string | null;
  packaging_type?: string | null;
  gst_rate?: number | null;
  gst_slab?: string | null;
  is_exclusive?: boolean | null;
  allow_loose_quantity?: boolean | null;
  loose_min_quantity?: number | null;
  loose_max_quantity?: number | null;
  loose_step_quantity?: number | null;
  loose_unit?: string | null;
}

interface CategoryRow {
  id: string;
  name: string;
  icon?: string | null;
}

interface ProductGroup {
  key: string;
  products: Product[];
}

// Practical cross-sell pairings. Suggestions are limited to products actually
// available in this same store; no catalogue items or prices are fabricated.
// Suggestions are intentionally allow-listed to the active RIVO.CITY store catalogue
// verified in Supabase. Products outside this exact list are never suggested.
function getCommonAddOnSuggestions(product: Product, availableProducts: Product[], cartIds: string[]): Product[] {
  const combinations: Record<string, string[]> = {
    // Face wash -> everyday bathing / hygiene add-ons
    '6f2d4dbf-8212-4a32-ad7e-d4bf3e85501d': [
      '13e7365b-a4ea-436b-ba61-9e4ad915c91f',
      '89622c0e-98eb-4189-82c8-22ad4c486f5c',
      '39e4c6e1-3009-43c2-99d9-429caa4c1107',
    ],
    'c4646d31-6e78-4992-953d-6eacae7a81b0': [
      '13e7365b-a4ea-436b-ba61-9e4ad915c91f',
      '89622c0e-98eb-4189-82c8-22ad4c486f5c',
      '39e4c6e1-3009-43c2-99d9-429caa4c1107',
    ],
    // Hand wash -> bathing soap / face wash
    '540da44c-9fce-4f5c-bee9-0f8202f43a80': [
      '13e7365b-a4ea-436b-ba61-9e4ad915c91f',
      '89622c0e-98eb-4189-82c8-22ad4c486f5c',
      '39e4c6e1-3009-43c2-99d9-429caa4c1107',
      '6f2d4dbf-8212-4a32-ad7e-d4bf3e85501d',
    ],
    'a5fd15d3-85b5-427b-8b3c-ea4144337de9': [
      '13e7365b-a4ea-436b-ba61-9e4ad915c91f',
      '89622c0e-98eb-4189-82c8-22ad4c486f5c',
      '39e4c6e1-3009-43c2-99d9-429caa4c1107',
      '6f2d4dbf-8212-4a32-ad7e-d4bf3e85501d',
    ],
    // Shampoo -> bathing essentials
    'e9b3143a-36fa-4c4a-a411-aeca2baaf10c': [
      '13e7365b-a4ea-436b-ba61-9e4ad915c91f',
      '89622c0e-98eb-4189-82c8-22ad4c486f5c',
      '39e4c6e1-3009-43c2-99d9-429caa4c1107',
    ],
    'e68b99cc-9194-4b69-89d8-d54b379fc44c': [
      '13e7365b-a4ea-436b-ba61-9e4ad915c91f',
      '89622c0e-98eb-4189-82c8-22ad4c486f5c',
      '39e4c6e1-3009-43c2-99d9-429caa4c1107',
    ],
    '7d909e82-d315-429d-81df-67d1d491d50e': [
      '13e7365b-a4ea-436b-ba61-9e4ad915c91f',
      '89622c0e-98eb-4189-82c8-22ad4c486f5c',
      '39e4c6e1-3009-43c2-99d9-429caa4c1107',
    ],
    // Milk <-> biscuits
    '5d2fd89b-1cb8-4632-9b2e-2ed776d43e39': [
      'a29d6182-d2b8-4724-823e-734b89b48fb6',
    ],
    'a29d6182-d2b8-4724-823e-734b89b48fb6': [
      '5d2fd89b-1cb8-4632-9b2e-2ed776d43e39',
    ],
    // Atta <-> salt and cooking spices
    'c620b9d0-23ac-4471-ad34-5d3ca0b2ee74': [
      '194d3dd0-51e9-432a-a550-3a24aeac3ff1',
      '3d35671c-9fa8-4fc7-abc1-8032ca6afda6',
      '1e194776-3e31-46a5-b5b9-0e849ca46af6',
      'ae2ffb10-7100-4099-9c7c-0b5583256630',
    ],
    '194d3dd0-51e9-432a-a550-3a24aeac3ff1': [
      'c620b9d0-23ac-4471-ad34-5d3ca0b2ee74',
      '3d35671c-9fa8-4fc7-abc1-8032ca6afda6',
      '1e194776-3e31-46a5-b5b9-0e849ca46af6',
      'ae2ffb10-7100-4099-9c7c-0b5583256630',
    ],
    '3d35671c-9fa8-4fc7-abc1-8032ca6afda6': [
      'c620b9d0-23ac-4471-ad34-5d3ca0b2ee74',
      '194d3dd0-51e9-432a-a550-3a24aeac3ff1',
      '1e194776-3e31-46a5-b5b9-0e849ca46af6',
      'ae2ffb10-7100-4099-9c7c-0b5583256630',
    ],
    '1e194776-3e31-46a5-b5b9-0e849ca46af6': [
      'c620b9d0-23ac-4471-ad34-5d3ca0b2ee74',
      '194d3dd0-51e9-432a-a550-3a24aeac3ff1',
      '3d35671c-9fa8-4fc7-abc1-8032ca6afda6',
      'ae2ffb10-7100-4099-9c7c-0b5583256630',
    ],
    'ae2ffb10-7100-4099-9c7c-0b5583256630': [
      'c620b9d0-23ac-4471-ad34-5d3ca0b2ee74',
      '194d3dd0-51e9-432a-a550-3a24aeac3ff1',
      '3d35671c-9fa8-4fc7-abc1-8032ca6afda6',
      '1e194776-3e31-46a5-b5b9-0e849ca46af6',
    ],
  };
  const allowedIds = combinations[String(product.id)] || [];
  if (!allowedIds.length) return [];
  const used = new Set<string>(cartIds.map(String));
  used.add(String(product.id));
  const availableById = new Map(availableProducts.map(candidate => [String(candidate.id), candidate]));
  return allowedIds
    .filter(id => !used.has(id))
    .map(id => availableById.get(id))
    .filter((candidate): candidate is Product => !!candidate && candidate.status === 'active' && Number(candidate.stock || 0) > 0)
    .slice(0, 2);
}


const { width: SCREEN_WIDTH } = Dimensions.get('window');

const CARD_WIDTH = (SCREEN_WIDTH - 40) / 2;

/*
 * VENDOR BANNER STANDARD
 *
 * Recommended vendor banner size:
 * 1600 × 600 px
 *
 * Aspect ratio:
 * 1600 / 600 = 2.6667
 * 8 / 3 = 2.6667
 *
 * Keeping the container at this ratio prevents the
 * customer's banner artwork from being cropped.
 */
const BANNER_ASPECT_RATIO = 8 / 3;
const BANNER_HEIGHT =
  SCREEN_WIDTH / BANNER_ASPECT_RATIO;

// --- HAVERSINE DISTANCE HELPER ---
function parseProductImages(value: unknown): string[] {
  const normalize = (items: unknown[]) => items
    .filter((item): item is string => typeof item === 'string')
    .map(item => item.trim())
    .filter(item => /^https?:\/\//i.test(item));

  if (!value) return [];
  if (Array.isArray(value)) return normalize(value);
  if (typeof value !== 'string') return [];

  const raw = value.trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return normalize(parsed);
    if (typeof parsed === 'string') return normalize([parsed]);
  } catch {
    // A plain URL is also supported.
  }
  return normalize([raw]);
}

function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;

  const dLat =
    ((lat2 - lat1) * Math.PI) / 180;

  const dLon =
    ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) *
      Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c =
    2 *
    Math.atan2(
      Math.sqrt(a),
      Math.sqrt(1 - a)
    );

  return R * c;
}

// --- BUSINESS HOURS HELPER ---
function parseTimeString(
  timeStr?: string
): { hours: number; minutes: number } | null {
  if (!timeStr) return null;

  const parts = timeStr.split(':');

  if (parts.length < 2) return null;

  return {
    hours: parseInt(parts[0], 10),
    minutes: parseInt(parts[1], 10),
  };
}

function format12Hour(
  timeStr?: string
): string {
  const parsed = parseTimeString(timeStr);

  if (!parsed) return '';

  const period =
    parsed.hours >= 12 ? 'PM' : 'AM';

  const hours12 =
    parsed.hours % 12 || 12;

  const minsStr =
    parsed.minutes < 10
      ? `0${parsed.minutes}`
      : `${parsed.minutes}`;

  return `${hours12}:${minsStr} ${period}`;
}

function getBusinessHoursDisplay(
  profile: VendorProfile | null
) {
  const rawHours =
    profile?.business_hours;

  const rawStatus = (
    profile?.store_status || 'closed'
  ).toLowerCase();

  const manualOverride =
    !!profile?.manual_override;

  let parsedHours:
    | BusinessHoursJSON
    | null = null;

  if (rawHours) {
    try {
      parsedHours =
        typeof rawHours === 'string'
          ? JSON.parse(rawHours)
          : rawHours;
    } catch {
      parsedHours = null;
    }
  }

  const days = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ];

  const now = new Date();

  const currentDayName =
    days[now.getDay()];

  const todaySchedule = parsedHours
    ? parsedHours[currentDayName]
    : null;

  let timeLabel =
    'Hours unavailable';

  let isClosingSoon = false;

  if (todaySchedule) {
    if (todaySchedule.closed) {
      timeLabel = 'Closed All Day';
    } else if (
      todaySchedule.open &&
      todaySchedule.close
    ) {
      timeLabel = `${format12Hour(
        todaySchedule.open
      )} - ${format12Hour(
        todaySchedule.close
      )}`;

      const closeTime =
        parseTimeString(
          todaySchedule.close
        );

      if (closeTime) {
        const currentMins =
          now.getHours() * 60 +
          now.getMinutes();

        const closeMins =
          closeTime.hours * 60 +
          closeTime.minutes;

        if (
          closeMins - currentMins > 0 &&
          closeMins - currentMins <= 45
        ) {
          isClosingSoon = true;
        }
      }
    }
  }

  if (
    manualOverride &&
    rawStatus === 'closed'
  ) {
    return {
      statusType: 'closed' as const,
      statusBadge: 'Closed',
      timeLabel,
      color: '#EF4444',
      bgColor: '#FEF2F2',
    };
  }

  if (rawStatus === 'closed') {
    return {
      statusType: 'closed' as const,
      statusBadge: 'Closed',
      timeLabel,
      color: '#EF4444',
      bgColor: '#FEF2F2',
    };
  }

  if (rawStatus === 'busy') {
    return {
      statusType: 'busy' as const,
      statusBadge: 'Busy',
      timeLabel,
      color: '#F97316',
      bgColor: '#FFF7ED',
    };
  }

  if (isClosingSoon) {
    return {
      statusType:
        'closing_soon' as const,
      statusBadge: 'Closing Soon',
      timeLabel,
      color: '#F97316',
      bgColor: '#FFF7ED',
    };
  }

  return {
    statusType: 'open' as const,
    statusBadge: 'Open Now',
    timeLabel,
    color: '#22CC71',
    bgColor: '#E8FBF0',
  };
}

// --- SHIMMER LOADER COMPONENT ---
function ShimmerView({
  style,
}: {
  style: any;
}) {
  const shimmerAnim =
    useRef(
      new Animated.Value(0)
    ).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(
        shimmerAnim,
        {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }
      )
    );

    loop.start();

    return () => loop.stop();
  }, [shimmerAnim]);

  const opacity =
    shimmerAnim.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: [0.3, 0.7, 0.3],
    });

  return (
    <Animated.View
      style={[
        style,
        {
          opacity,
          backgroundColor:
            '#E2E8F0',
        },
      ]}
    />
  );
}

function StoreSkeleton() {
  return (
    <View style={styles.container}>
      <ShimmerView
        style={styles.skeletonBanner}
      />

      <View style={styles.profileCard}>
        <View
          style={{
            flexDirection: 'row',
            justifyContent:
              'space-between',
          }}
        >
          <ShimmerView
            style={styles.skeletonAvatar}
          />

          <ShimmerView
            style={styles.skeletonBadge}
          />
        </View>

        <ShimmerView
          style={styles.skeletonTitle}
        />

        <ShimmerView
          style={styles.skeletonSubTitle}
        />

        <ShimmerView
          style={styles.skeletonMetrics}
        />
      </View>

      <View
        style={styles.skeletonGrid}
      >
        {[1, 2, 3, 4].map(
          (key) => (
            <ShimmerView
              key={key}
              style={styles.skeletonCard}
            />
          )
        )}
      </View>
    </View>
  );
}

// --- BANNER ITEM MEMOIZED ---
const BannerSlideItem =
  React.memo(
    ({ item }: { item: string }) => {
      useEffect(() => {
        if (item) {
          Image.prefetch(item);
        }
      }, [item]);

      return (
        <View
          style={
            styles.bannerItemContainer
          }
        >
          {item ? (
            <Image
              source={{
                uri: item,
              }}
              style={
                styles.bannerImage
              }
              /*
               * IMPORTANT:
               * Do NOT use "cover" here.
               *
               * Vendor artwork is 1600 × 600.
               * The container is also 8:3.
               *
               * "contain" guarantees that the
               * complete artwork remains visible.
               */
              resizeMode="contain"
            />
          ) : null}
        </View>
      );
    }
  );

// --- BANNER CAROUSEL ---
interface BannerCarouselProps {
  banners: string[];
  shopName: string;
  avatarUrl?: string | null;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onShare: () => void;
}

const BannerCarousel =
  React.memo(
    ({
      banners,
      shopName,
      avatarUrl,
      isFavorite,
      onToggleFavorite,
      onShare,
    }: BannerCarouselProps) => {
      const totalBanners =
        banners.length;

      const flatListRef =
        useRef<FlatList>(null);

      const [
        activeIndex,
        setActiveIndex,
      ] = useState(0);

      const activeIndexRef =
        useRef(0);

      const timerRef =
        useRef<
          ReturnType<
            typeof setTimeout
          > | null
        >(null);

      const isUserDragging =
        useRef(false);

      const loopedBanners =
        useMemo(() => {
          if (totalBanners <= 1) {
            return banners;
          }

          return [
            banners[
              totalBanners - 1
            ],
            ...banners,
            banners[0],
          ];
        }, [
          banners,
          totalBanners,
        ]);

      useEffect(() => {
        activeIndexRef.current =
          activeIndex;
      }, [activeIndex]);

      const clearAutoplayTimer =
        useCallback(() => {
          if (timerRef.current) {
            clearTimeout(
              timerRef.current
            );

            timerRef.current = null;
          }
        }, []);

      const scrollToLogicalIndex =
        useCallback(
          (
            index: number,
            animated = true
          ) => {
            if (
              totalBanners <= 1
            ) {
              return;
            }

            const normalizedIndex =
              ((index %
                totalBanners) +
                totalBanners) %
              totalBanners;

            requestAnimationFrame(
              () => {
                flatListRef.current?.scrollToIndex(
                  {
                    index:
                      normalizedIndex +
                      1,
                    animated,
                  }
                );
              }
            );
          },
          [totalBanners]
        );

      const scheduleNextSlide =
        useCallback(() => {
          clearAutoplayTimer();

          if (
            totalBanners <= 1 ||
            isUserDragging.current
          ) {
            return;
          }

          timerRef.current =
            setTimeout(() => {
              if (
                isUserDragging.current ||
                totalBanners <= 1
              ) {
                return;
              }

              const nextIndex =
                (activeIndexRef.current +
                  1) %
                totalBanners;

              scrollToLogicalIndex(
                nextIndex,
                true
              );
            }, 4000);
        }, [
          totalBanners,
          clearAutoplayTimer,
          scrollToLogicalIndex,
        ]);

      useEffect(() => {
        clearAutoplayTimer();

        activeIndexRef.current = 0;
        setActiveIndex(0);

        if (totalBanners > 1) {
          requestAnimationFrame(
            () => {
              flatListRef.current?.scrollToIndex(
                {
                  index: 1,
                  animated: false,
                }
              );
            }
          );
        }

        scheduleNextSlide();

        return () => {
          clearAutoplayTimer();
        };
      }, [
        banners,
        totalBanners,
        clearAutoplayTimer,
        scheduleNextSlide,
      ]);

      const handleScrollBeginDrag =
        () => {
          isUserDragging.current =
            true;

          clearAutoplayTimer();
        };

      const handleScrollEndDrag =
        () => {
          isUserDragging.current =
            false;
        };

      const handleMomentumScrollEnd =
        (
          event: NativeSyntheticEvent<NativeScrollEvent>
        ) => {
          if (
            totalBanners <= 1
          ) {
            scheduleNextSlide();
            return;
          }

          const contentOffset =
            event.nativeEvent
              .contentOffset.x;

          const rawIndex =
            Math.round(
              contentOffset /
                SCREEN_WIDTH
            );

          let logicalIndex =
            rawIndex - 1;

          if (rawIndex === 0) {
            logicalIndex =
              totalBanners - 1;

            requestAnimationFrame(
              () => {
                flatListRef.current?.scrollToIndex(
                  {
                    index:
                      totalBanners,
                    animated: false,
                  }
                );
              }
            );
          } else if (
            rawIndex ===
            totalBanners + 1
          ) {
            logicalIndex = 0;

            requestAnimationFrame(
              () => {
                flatListRef.current?.scrollToIndex(
                  {
                    index: 1,
                    animated: false,
                  }
                );
              }
            );
          }

          logicalIndex =
            ((logicalIndex %
              totalBanners) +
              totalBanners) %
            totalBanners;

          activeIndexRef.current =
            logicalIndex;

          setActiveIndex(
            logicalIndex
          );

          isUserDragging.current =
            false;

          scheduleNextSlide();
        };

      const handleScrollToIndexFailed =
        (info: {
          index: number;
        }) => {
          setTimeout(() => {
            flatListRef.current?.scrollToOffset(
              {
                offset:
                  info.index *
                  SCREEN_WIDTH,
                animated: false,
              }
            );
          }, 100);
        };

      const getItemLayout =
        useCallback(
          (_: any, index: number) => ({
            length:
              SCREEN_WIDTH,
            offset:
              SCREEN_WIDTH *
              index,
            index,
          }),
          []
        );

      const renderBannerItem =
        useCallback(
          ({
            item,
          }: {
            item: string;
          }) => (
            <BannerSlideItem
              item={item}
            />
          ),
          []
        );

      return (
        <View
          style={
            styles.carouselContainer
          }
        >
          {totalBanners > 0 ? (
            <FlatList
              ref={flatListRef}
              data={loopedBanners}
              horizontal
              pagingEnabled
              snapToInterval={
                SCREEN_WIDTH
              }
              snapToAlignment="center"
              decelerationRate="fast"
              showsHorizontalScrollIndicator={
                false
              }
              nestedScrollEnabled
              directionalLockEnabled
              disableIntervalMomentum
              initialScrollIndex={
                totalBanners > 1
                  ? 1
                  : 0
              }
              keyExtractor={(
                _,
                index
              ) =>
                `banner-slide-${index}`
              }
              renderItem={
                renderBannerItem
              }
              getItemLayout={
                getItemLayout
              }
              scrollEventThrottle={
                16
              }
              onScrollBeginDrag={
                handleScrollBeginDrag
              }
              onScrollEndDrag={
                handleScrollEndDrag
              }
              onMomentumScrollEnd={
                handleMomentumScrollEnd
              }
              onScrollToIndexFailed={
                handleScrollToIndexFailed
              }
            />
          ) : (
            <View
              style={
                styles.placeholderBannerContainer
              }
            >
              <LinearGradient
                colors={[
                  '#0F172A',
                  '#1E293B',
                  '#0F172A',
                ]}
                start={{
                  x: 0,
                  y: 0,
                }}
                end={{
                  x: 1,
                  y: 1,
                }}
                style={
                  StyleSheet.absoluteFill
                }
              />

              {avatarUrl ? (
                <Image
                  source={{
                    uri: avatarUrl,
                  }}
                  style={
                    styles.placeholderBannerAvatar
                  }
                />
              ) : (
                <View
                  style={
                    styles.placeholderBannerIconCircle
                  }
                >
                  <Ionicons
                    name="storefront-outline"
                    size={42}
                    color="#22CC71"
                  />
                </View>
              )}

              <Text
                style={
                  styles.placeholderBannerText
                }
              >
                {shopName}
              </Text>
            </View>
          )}

          {/* TOP HEADER FLOATING ACTIONS */}
          <View
            style={
              styles.bannerHeaderActions
            }
          >
            <Pressable
              onPress={() =>
                router.back()
              }
              style={
                styles.actionIconButton
              }
              hitSlop={8}
            >
              <Ionicons
                name="arrow-back"
                size={20}
                color="#0D0D0D"
              />
            </Pressable>

            <View
              style={
                styles.bannerRightActions
              }
            >
              <Pressable
                onPress={
                  onToggleFavorite
                }
                style={
                  styles.actionIconButton
                }
                hitSlop={8}
              >
                <Ionicons
                  name={
                    isFavorite
                      ? 'heart'
                      : 'heart-outline'
                  }
                  size={20}
                  color={
                    isFavorite
                      ? '#EF4444'
                      : '#0D0D0D'
                  }
                />
              </Pressable>

              <Pressable
                onPress={onShare}
                style={
                  styles.actionIconButton
                }
                hitSlop={8}
              >
                <Ionicons
                  name="share-social-outline"
                  size={19}
                  color="#0D0D0D"
                />
              </Pressable>
            </View>
          </View>

          {/* PAGINATION DOTS */}
          {totalBanners > 1 && (
            <View
              style={
                styles.paginationContainer
              }
            >
              {banners.map(
                (_, i) => {
                  const isActive =
                    i ===
                    activeIndex;

                  return (
                    <View
                      key={`dot-${i}`}
                      style={[
                        styles.paginationDot,
                        isActive
                          ? styles.paginationDotActive
                          : styles.paginationDotInactive,
                      ]}
                    />
                  );
                }
              )}
            </View>
          )}
        </View>
      );
    }
  );

// --- PRODUCT CARD COMPONENT ---
function StaggeredProductCard({
  item,
  packOptions,
  cartProductIds,
  index,
  isStoreClosed,
  isStoreOutOfRange,
  onAddToCart,
}: {
  item: Product;
  packOptions: Product[];
  cartProductIds: string[];
  index: number;
  isStoreClosed: boolean;
  isStoreOutOfRange: boolean;
  onAddToCart: (
    p: Product
  ) => void;
}) {
  const [selectedPackId, setSelectedPackId] = useState(item.id);
  useEffect(() => {
    if (!packOptions.some(option => option.id === selectedPackId)) {
      setSelectedPackId(item.id);
    }
  }, [item.id, packOptions, selectedPackId]);
  const selectedProduct = packOptions.find(option => option.id === selectedPackId) || item;
  const alreadyInCart = cartProductIds.includes(String(selectedProduct.id));
  const fadeAnim =
    useRef(
      new Animated.Value(0)
    ).current;

  const translateYAnim =
    useRef(
      new Animated.Value(18)
    ).current;

  const buttonScale =
    useRef(
      new Animated.Value(1)
    ).current;

  const stockVal =
    selectedProduct.stock != null
      ? Number(selectedProduct.stock)
      : 0;

  const isOutOfStock =
    stockVal === 0;

  const isLowStock =
    stockVal > 0 &&
    stockVal <= 5;

  const showMRP =
    selectedProduct.mrp != null &&
    Number(selectedProduct.mrp) > Number(selectedProduct.price);

  const discountPercent =
    showMRP
      ? Math.round(
          ((Number(selectedProduct.mrp) -
            Number(selectedProduct.price)) /
            Number(selectedProduct.mrp)) *
            100
        )
      : 0;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(
        fadeAnim,
        {
          toValue: 1,
          duration: 300,
          delay: Math.min(
            index * 40,
            200
          ),
          useNativeDriver: true,
        }
      ),

      Animated.spring(
        translateYAnim,
        {
          toValue: 0,
          delay: Math.min(
            index * 40,
            200
          ),
          friction: 7,
          useNativeDriver: true,
        }
      ),
    ]).start();
  }, [
    fadeAnim,
    translateYAnim,
    index,
  ]);

  const handleAddPress = () => {
    if (
      isOutOfStock ||
      isStoreClosed ||
      isStoreOutOfRange
    ) {
      return;
    }

    // Pack size and packaging are separate purchasable catalogue identities.
    // Do not force the variation-selector flow for these products.
    if (alreadyInCart) {
      removeFromCart(String(selectedProduct.id));
    } else {
      Animated.sequence([
        Animated.timing(
          buttonScale,
          {
            toValue: 0.92,
            duration: 80,
            useNativeDriver: true,
          }
        ),

        Animated.spring(
          buttonScale,
          {
            toValue: 1,
            friction: 4,
            useNativeDriver: true,
          }
        ),
      ]).start();

      const selectedPackLabel = [
        selectedProduct.product_variant,
        selectedProduct.pack_size || selectedProduct.weight,
        selectedProduct.packaging_type
      ].filter((value, index, all) => !!value && all.indexOf(value) === index).join(' | ');
      onAddToCart({
        ...selectedProduct,
        variant_name: selectedPackLabel || null
      });
    }
  };

  const isDisabled =
    isOutOfStock ||
    isStoreClosed;

  return (
    <Animated.View
      style={[
        styles.card,
        {
          opacity: fadeAnim,
          transform: [
            {
              translateY:
                translateYAnim,
            },
          ],
        },
      ]}
    >
      <Pressable
        style={({ pressed }) => [
          styles.cardInnerPressable,
          pressed && {
            opacity: 0.92,
          },
        ]}
        onPress={() =>
          router.push({
            pathname:
              '/product/[id]',
            params: {
              id: selectedProduct.id,
            },
          } as any)
        }
      >
        <View
          style={
            styles.imageContainer
          }
        >
          {parseProductImages(selectedProduct.image_url)[0] ? (
            <Image
              source={{
                uri: parseProductImages(selectedProduct.image_url)[0],
              }}
              style={
                styles.productImage
              }
              resizeMode="cover"
              onError={(event) => console.warn('Customer store product image failed to load:', selectedProduct.name, parseProductImages(selectedProduct.image_url)[0], event.nativeEvent.error)}
              onLoad={() => console.log('Customer store product image loaded:', selectedProduct.name)}
            />
          ) : (
            <View
              style={
                styles.productImagePlaceholder
              }
            >
              <Ionicons
                name="image-outline"
                size={32}
                color="#CBD5E1"
              />
            </View>
          )}

          {item.is_exclusive === true && <View style={[styles.discountBadge, { top: 6, right: 6, left: undefined, backgroundColor: '#0D0D0D' }]}><Text style={styles.discountText}>RIVO EXCLUSIVE</Text></View>}
          {packOptions.length > 1 && (
            <View style={styles.variantCountBadge}>
              <Text style={styles.variantCountText}>{packOptions.length} variants</Text>
            </View>
          )}
          {showMRP &&
            discountPercent >
              0 && (
              <View
                style={
                  styles.discountBadge
                }
              >
                <Text
                  style={
                    styles.discountText
                  }
                >
                  {discountPercent}%
                  {' '}OFF
                </Text>
              </View>
            )}

          <View
            style={[
              styles.stockBadge,
              isOutOfStock
                ? styles.stockBadgeOut
                : isLowStock
                ? styles.stockBadgeLow
                : styles.stockBadgeIn,
            ]}
          >
            <View
              style={[
                styles.stockDot,
                {
                  backgroundColor:
                    isOutOfStock
                      ? '#EF4444'
                      : isLowStock
                      ? '#F97316'
                      : '#22CC71',
                },
              ]}
            />

            <Text
              style={[
                styles.stockStatusText,
                {
                  color:
                    isOutOfStock
                      ? '#EF4444'
                      : isLowStock
                      ? '#C2410C'
                      : '#15803D',
                },
              ]}
            >
              {isOutOfStock
                ? 'Out of Stock'
                : isLowStock
                ? `Only ${stockVal} left`
                : 'In Stock'}
            </Text>
          </View>
        </View>

        <View
          style={
            styles.cardContent
          }
        >
          <Text
            style={styles.productName}
            numberOfLines={2}
          >
            {item.name}
          </Text>

          {!!item.product_variant && (
            <Text style={styles.productVariantMeta} numberOfLines={1}>
              {item.product_variant}
            </Text>
          )}



          {(packOptions.length === 1 && !!(selectedProduct.pack_size || selectedProduct.weight || selectedProduct.packaging_type)) && (
            <Text style={styles.productVariantMeta} numberOfLines={1}>
              {[selectedProduct.pack_size || selectedProduct.weight, selectedProduct.packaging_type].filter(Boolean).join(' | ')}
            </Text>
          )}

          <View style={styles.priceRow}>
            <Text style={styles.productPrice}>
              ₹{selectedProduct.price}
            </Text>
            {showMRP && (
              <Text style={styles.productMRP}>
                ₹{selectedProduct.mrp}
              </Text>
            )}
          </View>
        </View>
      </Pressable>

      <View
        style={styles.actionRow}
      >
        <Animated.View
          style={{
            transform: [
              {
                scale:
                  buttonScale,
              },
            ],
            width: '100%',
          }}
        >
          <Pressable
            style={[
              styles.addToCartButton,
              isDisabled &&
                styles.outOfStockBtn,
              alreadyInCart &&
                !isStoreClosed &&
                styles.alreadyInCartBtn,
            ]}
            onPress={
              handleAddPress
            }
            disabled={isDisabled}
          >
            <Text
              style={[
                styles.addToCartButtonText,
                isDisabled &&
                  styles.outOfStockBtnText,
                alreadyInCart &&
                  !isStoreClosed &&
                  styles.alreadyInCartBtnText,
              ]}
            >
              {isStoreClosed
                ? 'STORE CLOSED'
                : isStoreOutOfRange
                  ? 'OUT OF RANGE'
                  : isOutOfStock
                ? 'OUT OF STOCK'
                : alreadyInCart
                ? 'REMOVE'
                : 'ADD'}
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

// --- MAIN STORE SCREEN ---
export default function StoreScreen() {
  const { id } =
    useLocalSearchParams();

  const vendorId = Array.isArray(id)
    ? id[0]
    : id;

  const [
    vendorProfile,
    setVendorProfile,
  ] = useState<
    VendorProfile | null
  >(null);

  const [
    banners,
    setBanners,
  ] = useState<string[]>([]);

  const [
    products,
    setProducts,
  ] = useState<Product[]>([]);

  const [
    categories,
    setCategories,
  ] = useState<CategoryRow[]>(
    []
  );

  const [
    customerCoords,
    setCustomerCoords,
  ] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);

  const [
    searchQuery,
    setSearchQuery,
  ] = useState('');

  const [
    selectedCategory,
    setSelectedCategory,
  ] = useState<string | null>(
    null
  );

  const [
    cartItems,
    setCartItems,
  ] = useState(getCart());

  const [addOnSuggestions, setAddOnSuggestions] = useState<Product[]>([]);
  const [isAddOnModalVisible, setIsAddOnModalVisible] = useState(false);

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    isFavorite,
    setIsFavorite,
  ] = useState(false);

  const headerOpacity =
    useRef(
      new Animated.Value(0)
    ).current;

  const productsListOpacity =
    useRef(
      new Animated.Value(1)
    ).current;

  const cartSlideAnim =
    useRef(
      new Animated.Value(120)
    ).current;

  const cartBounceAnim =
    useRef(
      new Animated.Value(1)
    ).current;

  const prevCartCount =
    useRef(cartItems.length);

  // --- REALTIME SUBSCRIPTION ---
  useEffect(() => {
    if (!vendorId) return;

    let profileChannel:
      | ReturnType<
          typeof supabase.channel
        >
      | null = null;

    let bannerChannel:
      | ReturnType<
          typeof supabase.channel
        >
      | null = null;

    const profileChannelName =
      `customer-vendor-profile-${vendorId}`;

    const bannerChannelName =
      `customer-vendor-banners-${vendorId}`;

    const existingChannels =
      supabase.getChannels();

    const existingProfileChannel =
      existingChannels.find(
        (ch) =>
          ch.topic ===
          `realtime:${profileChannelName}`
      );

    if (
      existingProfileChannel
    ) {
      supabase.removeChannel(
        existingProfileChannel
      );
    }

    profileChannel =
      supabase
        .channel(
          profileChannelName
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'vendor_profiles',
            filter: `vendor_id=eq.${vendorId}`,
          },
          (payload: any) => {
            if (payload.new) {
              setVendorProfile(
                (prev) => ({
                  ...prev,
                  ...(payload.new as VendorProfile),
                })
              );
            }
          }
        );

    profileChannel.subscribe();

    const existingBannerChannel =
      existingChannels.find(
        (ch) =>
          ch.topic ===
          `realtime:${bannerChannelName}`
      );

    if (
      existingBannerChannel
    ) {
      supabase.removeChannel(
        existingBannerChannel
      );
    }

    bannerChannel =
      supabase
        .channel(
          bannerChannelName
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'vendor_profile_banners',
            filter: `vendor_id=eq.${vendorId}`,
          },
          () => {
            fetchBannersOnly();
          }
        );

    bannerChannel.subscribe();

    return () => {
      if (profileChannel) {
        supabase.removeChannel(
          profileChannel
        );
      }

      if (bannerChannel) {
        supabase.removeChannel(
          bannerChannel
        );
      }
    };
  }, [vendorId]);

  // --- CART SUBSCRIPTION ---
  useEffect(() => {
    const unsubscribe =
      subscribeCart(() => {
        const newCart =
          getCart();

        const newCount =
          newCart.length;

        setCartItems([
          ...newCart,
        ]);

        if (
          prevCartCount.current ===
            0 &&
          newCount > 0
        ) {
          Animated.spring(
            cartSlideAnim,
            {
              toValue: 0,
              friction: 7,
              tension: 40,
              useNativeDriver: true,
            }
          ).start();
        } else if (
          prevCartCount.current >
            0 &&
          newCount === 0
        ) {
          Animated.timing(
            cartSlideAnim,
            {
              toValue: 120,
              duration: 250,
              useNativeDriver: true,
            }
          ).start();
        }

        if (newCount > 0) {
          Animated.sequence([
            Animated.spring(
              cartBounceAnim,
              {
                toValue: 1.05,
                useNativeDriver: true,
                speed: 20,
              }
            ),
            Animated.spring(
              cartBounceAnim,
              {
                toValue: 1,
                useNativeDriver: true,
                friction: 4,
              }
            ),
          ]).start();
        }

        prevCartCount.current =
          newCount;
      });

    return unsubscribe;
  }, [
    cartSlideAnim,
    cartBounceAnim,
  ]);

  useEffect(() => {
    if (cartItems.length > 0) {
      cartSlideAnim.setValue(0);
    }
  }, []);

  useEffect(() => {
    if (!vendorId) {
      setLoading(false);
      return;
    }

    async function fetchData() {
      try {
        setLoading(true);

        await Promise.all([
          fetchVendorAndBanners(),
          fetchProductsAndCategories(),
          fetchCustomerAddress(),
        ]);
      } catch (err) {
        console.error(
          'Error fetching store screen data:',
          err
        );
      } finally {
        setLoading(false);

        Animated.timing(
          headerOpacity,
          {
            toValue: 1,
            duration: 350,
            useNativeDriver: true,
          }
        ).start();
      }
    }

    fetchData();
  }, [vendorId]);

  // --- FETCH BANNERS ONLY ---
  async function fetchBannersOnly() {
    const bannersRes =
      await supabase
        .from(
          'vendor_profile_banners'
        )
        .select(
          'banner_url, banner_order'
        )
        .eq(
          'vendor_id',
          vendorId
        )
        .eq(
          'is_active',
          true
        )
        .order(
          'banner_order',
          {
            ascending: true,
          }
        );

    const bannerList: string[] =
      [];

    if (
      !bannersRes.error &&
      bannersRes.data &&
      bannersRes.data.length > 0
    ) {
      bannersRes.data.forEach(
        (b: {
          banner_url?: string;
          banner_order?: number;
        }) => {
          if (b.banner_url) {
            bannerList.push(
              b.banner_url
            );
          }
        }
      );
    }

    if (
      bannerList.length === 0 &&
      vendorProfile?.banner_url
    ) {
      bannerList.push(
        vendorProfile.banner_url
      );
    }

    bannerList.forEach(
      (url) =>
        Image.prefetch(url)
    );

    setBanners(
      bannerList
    );
  }

  // --- FETCH VENDOR + BANNERS ---
  async function fetchVendorAndBanners() {
    const vendorPromise =
      supabase.rpc(
        'get_customer_store_profile',
        { p_vendor_id: vendorId }
      ).maybeSingle();

    const bannersPromise =
      supabase
        .from(
          'vendor_profile_banners'
        )
        .select(
          'banner_url, banner_order'
        )
        .eq(
          'vendor_id',
          vendorId
        )
        .eq(
          'is_active',
          true
        )
        .order(
          'banner_order',
          {
            ascending: true,
          }
        );

    const [
      vendorRes,
      bannersRes,
    ] = await Promise.all([
      vendorPromise,
      bannersPromise,
    ]);

    let loadedProfile:
      | VendorProfile
      | null = null;

    if (
      !vendorRes.error &&
      vendorRes.data
    ) {
      const profileRow = vendorRes.data as any;
      loadedProfile = {
        ...profileRow,
        vendors: { shop_name: profileRow.shop_name },
      } as VendorProfile;

      setVendorProfile(
        loadedProfile
      );
    }

    const bannerList: string[] =
      [];

    if (
      !bannersRes.error &&
      bannersRes.data &&
      bannersRes.data.length > 0
    ) {
      bannersRes.data.forEach(
        (b: {
          banner_url?: string;
          banner_order?: number;
        }) => {
          if (b.banner_url) {
            bannerList.push(
              b.banner_url
            );
          }
        }
      );
    }

    if (
      bannerList.length === 0 &&
      loadedProfile?.banner_url
    ) {
      bannerList.push(
        loadedProfile.banner_url
      );
    }

    bannerList.forEach(
      (url) =>
        Image.prefetch(url)
    );

    setBanners(
      bannerList
    );
  }

  // --- FETCH PRODUCTS + CATEGORIES ---
  async function fetchProductsAndCategories() {
    const catPromise =
      supabase
        .from(
          'product_categories'
        )
        .select(
          'id, name, icon'
        )
        .eq('status', 'active')
        .not('parent_id', 'is', null);

    const prodPromise =
      supabase
        .from('products')
        .select('id, name, brand, description, price, mrp, image_url, hide_shared_image, universal_product_id, category_id, status, stock, vendor_id, weight, pack_size, product_variant, packaging_type, gst_rate, gst_slab, is_exclusive, allow_loose_quantity, loose_min_quantity, loose_max_quantity, loose_step_quantity, loose_unit')
        .eq('vendor_id', vendorId)
        .eq('status', 'active')
        .gt('stock', 0)
        .order('name', { ascending: true });

    const [
      catRes,
      prodRes,
    ] = await Promise.all([
      catPromise,
      prodPromise,
    ]);

    if (
      !catRes.error &&
      catRes.data
    ) {
      setCategories(
        catRes.data as CategoryRow[]
      );
    }

    if (!prodRes.error && prodRes.data) {
      const vendorProducts = prodRes.data as Product[];
      const missingMasterIds = Array.from(
        new Set(
          vendorProducts
            .filter(product => !product.hide_shared_image && !parseProductImages(product.image_url).length && product.universal_product_id)
            .map(product => product.universal_product_id as string)
        )
      );

      // Match the Vendor Portal image-resolution order:
      // vendor-owned image -> shared catalogue gallery -> canonical master image.
      const sharedImages = new Map<string, string>();
      const canonicalImages = new Map<string, string>();

      if (missingMasterIds.length > 0) {
        const [galleryResult, masterResult] = await Promise.all([
          supabase
            .from('universal_product_images')
            .select('universal_product_id, image_url, is_primary, created_at')
            .in('universal_product_id', missingMasterIds)
            .order('is_primary', { ascending: false })
            .order('created_at', { ascending: true }),
          supabase
            .from('universal_products')
            .select('id, image_url')
            .in('id', missingMasterIds),
        ]);

        if (galleryResult.error) {
          console.warn('Shared catalogue product images could not be loaded:', galleryResult.error.message);
        } else {
          (galleryResult.data || []).forEach((imageRow: any) => {
            const firstImage = parseProductImages(imageRow.image_url)[0];
            if (firstImage && !sharedImages.has(imageRow.universal_product_id)) {
              sharedImages.set(imageRow.universal_product_id, firstImage);
            }
          });
        }

        if (masterResult.error) {
          console.warn('Canonical product images could not be loaded:', masterResult.error.message);
        } else {
          (masterResult.data || []).forEach((master: any) => {
            const firstImage = parseProductImages(master.image_url)[0];
            if (firstImage) canonicalImages.set(master.id, firstImage);
          });
        }
      }

      const productsWithFallbackImages = vendorProducts.map(product => {
        const masterId = product.universal_product_id;
        const vendorImage = parseProductImages(product.image_url)[0];
        const fallbackImage = !product.hide_shared_image && masterId
          ? sharedImages.get(masterId) || canonicalImages.get(masterId) || null
          : null;

        return {
          ...product,
          image_url: vendorImage || fallbackImage,
        };
      });

      setProducts(productsWithFallbackImages);
    } else if (prodRes.error) {
      console.warn('Store products could not be loaded:', prodRes.error.message);
      setProducts([]);
    }
  }

  // --- FETCH CUSTOMER ADDRESS ---
  async function fetchCustomerAddress() {
    try {
      const {
        data: authData,
        error: authError,
      } =
        await supabase.auth.getUser();

      if (
        authError ||
        !authData?.user
      ) {
        return;
      }

      const user =
        authData.user;

      const {
        data: customer,
        error: customerError,
      } =
        await supabase
          .from('customers')
          .select('id')
          .eq(
            'auth_user_id',
            user.id
          )
          .maybeSingle();

      if (
        customerError ||
        !customer
      ) {
        return;
      }

      const {
        data: addressData,
        error: addressError,
      } =
        await supabase
          .from(
            'customer_addresses'
          )
          .select(
            'latitude, longitude'
          )
          .eq(
            'customer_id',
            customer.id
          )
          .eq(
            'is_default',
            true
          )
          .maybeSingle();

      if (
        addressError ||
        !addressData
      ) {
        return;
      }

      if (
        addressData.latitude ==
          null ||
        addressData.longitude ==
          null
      ) {
        return;
      }

      setCustomerCoords({
        latitude: Number(
          addressData.latitude
        ),
        longitude: Number(
          addressData.longitude
        ),
      });
    } catch (err) {
      console.error(
        'Error fetching customer address:',
        err
      );
    }
  }

  const [globalMaxDeliveryRadius, setGlobalMaxDeliveryRadius] = useState(3);
  useEffect(() => {
    let active = true;
    async function loadGlobalRadius() {
      const { data, error } = await supabase.from('platform_config').select('config_value').eq('config_key', 'maxDeliveryRadius').maybeSingle();
      if (!active || error) return;
      const parsed = typeof data?.config_value === 'string'
        ? (() => { try { return JSON.parse(data.config_value as string); } catch { return {}; } })()
        : (data?.config_value || {});
      const radius = Number((parsed as any).maxDeliveryRadius);
      if (Number.isFinite(radius) && radius > 0) setGlobalMaxDeliveryRadius(radius);
    }
    loadGlobalRadius();
    return () => { active = false; };
  }, []);

  const distanceKm = useMemo(() => {
    if (customerCoords?.latitude == null || customerCoords?.longitude == null ||
        vendorProfile?.latitude == null || vendorProfile?.longitude == null) return null;
    return calculateDistance(customerCoords.latitude, customerCoords.longitude, Number(vendorProfile.latitude), Number(vendorProfile.longitude));
  }, [customerCoords, vendorProfile?.latitude, vendorProfile?.longitude]);

  const effectiveDeliveryRadiusKm = useMemo(() => {
    const radius = Number(vendorProfile?.delivery_radius_km);
    const vendorLimit = Number.isFinite(radius) && radius > 0 ? radius : globalMaxDeliveryRadius;
    return Math.min(globalMaxDeliveryRadius, vendorLimit);
  }, [vendorProfile?.delivery_radius_km, globalMaxDeliveryRadius]);

  const isOutOfDeliveryRange = distanceKm != null && distanceKm > effectiveDeliveryRadiusKm;
  const distanceText = distanceKm != null ? `${distanceKm.toFixed(1)} km` : null;

  const hoursDisplay =
    useMemo(() => {
      return getBusinessHoursDisplay(
        vendorProfile
      );
    }, [vendorProfile]);

  const isStoreClosed =
    useMemo(() => {
      return (
        (
          vendorProfile?.store_status ||
          'closed'
        ).toLowerCase() ===
        'closed'
      );
    }, [vendorProfile]);

  const isStoreBusy =
    useMemo(() => {
      return (
        vendorProfile?.store_status ||
        ''
      ).toLowerCase() ===
        'busy';
    }, [vendorProfile]);

  const prepTimeText =
    useMemo(() => {
      if (
        vendorProfile?.preparation_time_minutes !=
        null
      ) {
        return `${vendorProfile.preparation_time_minutes} mins`;
      }

      return '15-25 mins';
    }, [vendorProfile]);

  const activeCategories =
    useMemo(() => {
      const catIds =
        new Set<string>();

      products.forEach(
        (p) => {
          if (p.category_id) {
            catIds.add(
              p.category_id
            );
          }
        }
      );

      return categories.filter(
        (c) =>
          catIds.has(c.id)
      );
    }, [
      products,
      categories,
    ]);

  const filteredProducts =
    useMemo(() => {
      const queryTokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
      return products.filter((p) => {
        const searchable = [
          p.name,
          p.brand,
          p.product_variant,
          p.pack_size,
          p.weight,
          p.packaging_type
        ].filter(Boolean).join(' ').toLowerCase();
        // Match each search term independently so brand, size and product-name
        // words can be entered in any order without widening beyond this store.
        const matchesSearch = queryTokens.length === 0 || queryTokens.every(token => searchable.includes(token));
        const matchesCategory = selectedCategory
          ? p.category_id === selectedCategory
          : true;
        return matchesSearch && matchesCategory;
      });
    }, [products, searchQuery, selectedCategory]);

  const groupedProducts = useMemo<ProductGroup[]>(() => {
    const groups = new Map<string, Product[]>();
    filteredProducts.forEach(product => {
      const identity = [
        product.name.trim().toLowerCase(),
        String(product.brand || '').trim().toLowerCase(),
        String(product.product_variant || '').trim().toLowerCase()
      ].join('::');
      const existing = groups.get(identity) || [];
      existing.push(product);
      groups.set(identity, existing);
    });
    return Array.from(groups.entries()).map(([key, options]) => ({
      key,
      products: options.sort((a, b) =>
        String(a.pack_size || a.weight || '').localeCompare(String(b.pack_size || b.weight || ''), undefined, { numeric: true })
      )
    }));
  }, [filteredProducts]);

  const handleCategorySelect =
    (catId: string | null) => {
      Animated.timing(
        productsListOpacity,
        {
          toValue: 0.3,
          duration: 100,
          useNativeDriver: true,
        }
      ).start(() => {
        setSelectedCategory(
          catId
        );

        Animated.timing(
          productsListOpacity,
          {
            toValue: 1,
            duration: 180,
            useNativeDriver: true,
          }
        ).start();
      });
    };

  const handleShare =
    async () => {
      try {
        const name =
          vendorProfile?.vendors
            ?.shop_name ||
          'Store';

        await Share.share({
          message: `Check out ${name} on Rivo!`,
        });
      } catch {
        // Ignored
      }
    };

  const totalCartQuantity =
    useMemo(() => {
      return cartItems.reduce(
        (acc, curr) =>
          acc +
          (curr.quantity || 0),
        0
      );
    }, [cartItems]);

  const totalCartPrice =
    useMemo(() => {
      return cartItems.reduce(
        (acc, curr) =>
          acc +
          curr.price *
            (curr.quantity || 0),
        0
      );
    }, [cartItems]);

  const shopName =
    vendorProfile?.vendors
      ?.shop_name ||
    'Store';

  const handleAddToCart =
    useCallback(
      (product: Product) => {
        if (isOutOfDeliveryRange) return;
        const added = addToCart(product);
        if (!added) return;
        const suggestions = getCommonAddOnSuggestions(
          product,
          products,
          getCart().map(item => String(item.id))
        );
        if (suggestions.length) {
          setAddOnSuggestions(suggestions);
          setIsAddOnModalVisible(true);
        }
      },
      [isOutOfDeliveryRange, products]
    );

  if (loading) {
    return <StoreSkeleton />;
  }

  return (
    <View
      style={styles.container}
    >
      <Animated.FlatList
        key="store-grid-2-col"
        data={groupedProducts}
        keyExtractor={(group) =>
          group.key
        }
        numColumns={2}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        columnWrapperStyle={
          styles.rowWrapper
        }
        contentContainerStyle={
          styles.productsList
        }
        showsVerticalScrollIndicator={
          false
        }
        style={{
          opacity:
            productsListOpacity,
        }}
        ListHeaderComponent={
          <View
            style={
              styles.topSectionContainer
            }
          >
            {/* HERO BANNER CAROUSEL */}
            <BannerCarousel
              banners={banners}
              shopName={shopName}
              avatarUrl={
                vendorProfile?.avatar_url
              }
              isFavorite={
                isFavorite
              }
              onToggleFavorite={() =>
                setIsFavorite(
                  !isFavorite
                )
              }
              onShare={
                handleShare
              }
            />

            {/* FLOATING STORE INFO CARD */}
            <Animated.View
              style={[
                styles.profileCard,
                {
                  opacity:
                    headerOpacity,
                },
              ]}
            >
              <View
                style={
                  styles.cardHeaderRow
                }
              >
                <View
                  style={
                    styles.avatarWrapper
                  }
                >
                  {vendorProfile?.avatar_url ? (
                    <Image
                      source={{
                        uri: vendorProfile.avatar_url,
                      }}
                      style={
                        styles.avatar
                      }
                      resizeMode="cover"
                    />
                  ) : (
                    <View
                      style={[
                        styles.avatar,
                        styles.avatarPlaceholder,
                      ]}
                    >
                      <Text
                        style={
                          styles.avatarText
                        }
                      >
                        {shopName
                          .charAt(0)
                          .toUpperCase()}
                      </Text>
                    </View>
                  )}
                </View>

                {/* STATUS BADGE */}
                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor:
                        hoursDisplay.bgColor,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.statusDot,
                      {
                        backgroundColor:
                          hoursDisplay.color,
                      },
                    ]}
                  />

                  <Text
                    style={[
                      styles.statusBadgeText,
                      {
                        color:
                          hoursDisplay.color,
                      },
                    ]}
                  >
                    {
                      hoursDisplay.statusBadge
                    }
                  </Text>
                </View>
              </View>

              <View
                style={
                  styles.storeNameRow
                }
              >
                <Text
                  style={
                    styles.storeName
                  }
                  numberOfLines={1}
                >
                  {shopName}
                </Text>

                <Ionicons
                  name="checkmark-circle"
                  size={18}
                  color="#22CC71"
                  style={
                    styles.verifiedBadge
                  }
                />
              </View>

              {vendorProfile?.tagline ? (
                <Text
                  style={
                    styles.storeTagline
                  }
                  numberOfLines={1}
                >
                  {
                    vendorProfile.tagline
                  }
                </Text>
              ) : null}

              {/* STORE CLOSED BANNER */}
              {isStoreClosed && (
                <View
                  style={
                    styles.closedWarningBanner
                  }
                >
                  <Ionicons
                    name="information-circle"
                    size={15}
                    color="#EF4444"
                  />

                  <Text
                    style={
                      styles.closedWarningText
                    }
                  >
                    Store is closed.
                    Orders are
                    currently
                    unavailable.
                  </Text>
                </View>
              )}

              {isOutOfDeliveryRange && (
                <View style={styles.closedWarningBanner}>
                  <Ionicons name="location-outline" size={15} color="#DC2626" />
                  <Text style={styles.closedWarningText}>
                    Out of delivery range. This store is {distanceKm?.toFixed(1)} km away; delivery is available within {effectiveDeliveryRadiusKm} km. You can still browse products.
                  </Text>
                </View>
              )}

              {/* STORE BUSY BANNER */}
              {isStoreBusy && (
                <View
                  style={
                    styles.busyWarningBanner
                  }
                >
                  <Ionicons
                    name="alert-circle"
                    size={15}
                    color="#F97316"
                  />

                  <Text
                    style={
                      styles.busyWarningText
                    }
                  >
                    High order
                    volume.
                    Deliveries may
                    take slightly
                    longer.
                  </Text>
                </View>
              )}

              <View
                style={
                  styles.cardDivider
                }
              />

              {/* METRICS ROW */}
              <View
                style={
                  styles.metricsContainer
                }
              >
                <View
                  style={
                    styles.metricItem
                  }
                >
                  <Ionicons
                    name="star"
                    size={14}
                    color="#F59E0B"
                  />

                  <Text
                    style={
                      styles.metricItemText
                    }
                  >
                    4.8
                  </Text>
                </View>

                <View
                  style={
                    styles.metricDotSeparator
                  }
                />

                <View
                  style={
                    styles.metricItem
                  }
                >
                  <Ionicons
                    name="time-outline"
                    size={14}
                    color="#64748B"
                  />

                  <Text
                    style={
                      styles.metricItemText
                    }
                  >
                    {
                      prepTimeText
                    }
                  </Text>
                </View>

                {distanceText && (
                  <>
                    <View
                      style={
                        styles.metricDotSeparator
                      }
                    />

                    <View
                      style={
                        styles.metricItem
                      }
                    >
                      <Ionicons
                        name="location-outline"
                        size={14}
                        color="#64748B"
                      />

                      <Text
                        style={
                          styles.metricItemText
                        }
                      >
                        {
                          distanceText
                        }
                      </Text>
                    </View>
                  </>
                )}
              </View>

              <View
                style={
                  styles.todayTimingsRow
                }
              >
                <Ionicons
                  name="calendar-outline"
                  size={13}
                  color="#94A3B8"
                />

                <Text
                  style={
                    styles.todayTimingsText
                  }
                >
                  Today:{' '}
                  {
                    hoursDisplay.timeLabel
                  }
                </Text>
              </View>
            </Animated.View>

            {/* SEARCH BAR */}
            <View
              style={
                styles.searchContainer
              }
            >
              <View
                style={
                  styles.searchInner
                }
              >
                <Ionicons
                  name="search"
                  size={18}
                  color="#94A3B8"
                />

                <TextInput
                  style={
                    styles.searchInput
                  }
                  placeholder="Search products in store..."
                  placeholderTextColor="#94A3B8"
                  value={
                    searchQuery
                  }
                  onChangeText={
                    setSearchQuery
                  }
                />

                {searchQuery.length >
                  0 && (
                  <Pressable
                    onPress={() =>
                      setSearchQuery(
                        ''
                      )
                    }
                    hitSlop={6}
                  >
                    <Ionicons
                      name="close-circle"
                      size={18}
                      color="#94A3B8"
                    />
                  </Pressable>
                )}
              </View>
            </View>

            {/* CATEGORY CHIPS */}
            {activeCategories.length >
              0 && (
              <View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={
                    false
                  }
                  contentContainerStyle={
                    styles.categoriesList
                  }
                >
                  <Pressable
                    onPress={() =>
                      handleCategorySelect(
                        null
                      )
                    }
                    style={({
                      pressed,
                    }) => [
                      styles.chip,
                      selectedCategory ===
                      null
                        ? styles.chipSelected
                        : styles.chipInactive,
                      pressed &&
                        styles.chipPressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selectedCategory ===
                          null &&
                          styles.chipTextSelected,
                      ]}
                    >
                      All Items
                    </Text>
                  </Pressable>

                  {activeCategories.map(
                    (cat) => {
                      const isSelected =
                        selectedCategory ===
                        cat.id;

                      return (
                        <Pressable
                          key={cat.id}
                          onPress={() =>
                            handleCategorySelect(
                              cat.id
                            )
                          }
                          style={({
                            pressed,
                          }) => [
                            styles.chip,
                            isSelected
                              ? styles.chipSelected
                              : styles.chipInactive,
                            pressed &&
                              styles.chipPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              isSelected &&
                                styles.chipTextSelected,
                            ]}
                          >
                            {
                              cat.name
                            }
                          </Text>
                        </Pressable>
                      );
                    }
                  )}
                </ScrollView>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          <View
            style={
              styles.emptyStateContainer
            }
          >
            <View
              style={
                styles.emptyIconCircle
              }
            >
              <Ionicons
                name="basket-outline"
                size={44}
                color="#94A3B8"
              />
            </View>

            <Text
              style={
                styles.emptyTitle
              }
            >
              No items found
            </Text>

            <Text
              style={
                styles.emptySubText
              }
            >
              Try searching for
              something else or
              pick another
              category.
            </Text>
          </View>
        }
        renderItem={({ item: group, index }) => (
          <StaggeredProductCard
            item={group.products[0]}
            packOptions={group.products}
            cartProductIds={cartItems.map(cartItem => String(cartItem.id))}
            index={index}
            isStoreClosed={isStoreClosed}
            isStoreOutOfRange={isOutOfDeliveryRange}
            onAddToCart={handleAddToCart}
          />
        )}
      />

      {/* FLOATING CART BAR */}
      {cartItems.length > 0 && (
        <Animated.View
          style={[
            styles.floatingCartContainer,
            {
              transform: [
                {
                  translateY:
                    cartSlideAnim,
                },
                {
                  scale:
                    cartBounceAnim,
                },
              ],
            },
          ]}
        >
          <Pressable
            onPress={() => {
              if (
                !isStoreClosed && !isOutOfDeliveryRange
              ) {
                router.push(
                  '/cart'
                );
              }
            }}
            disabled={
              isStoreClosed || isOutOfDeliveryRange
            }
            style={({ pressed }) => [
              styles.floatingCartButton,
              (isStoreClosed || isOutOfDeliveryRange) &&
                styles.floatingCartDisabled,
              pressed && {
                opacity: 0.92,
              },
            ]}
          >
            <View
              style={
                styles.floatingCartLeft
              }
            >
              <View
                style={
                  styles.cartIconWrapper
                }
              >
                <Ionicons
                  name="bag"
                  size={18}
                  color={
                    isStoreClosed
                      ? '#94A3B8'
                      : '#22CC71'
                  }
                />

                <View
                  style={
                    styles.cartCountBadge
                  }
                >
                  <Text
                    style={
                      styles.cartCountText
                    }
                  >
                    {
                      totalCartQuantity
                    }
                  </Text>
                </View>
              </View>

              <View>
                <Text
                  style={
                    styles.cartPriceText
                  }
                >
                  ₹{totalCartPrice}
                </Text>

                <Text
                  style={
                    styles.cartSubText
                  }
                >
                  {isStoreClosed
                    ? 'Closed for ordering'
                    : isOutOfDeliveryRange
                      ? 'Outside delivery area'
                      : 'View cart & checkout'}
                </Text>
              </View>
            </View>

            <View
              style={
                styles.floatingCartRight
              }
            >
              <Text
                style={
                  styles.viewCartText
                }
              >
                {isStoreClosed
                  ? 'Closed'
                  : isOutOfDeliveryRange
                    ? 'Out of range'
                    : 'View Cart'}
              </Text>

              <Ionicons
                name="arrow-forward"
                size={16}
                color="#FFFFFF"
              />
            </View>
          </Pressable>
        </Animated.View>
      )}

      <Modal
        visible={isAddOnModalVisible}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setIsAddOnModalVisible(false)}
      >
        <View style={styles.addOnModalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setIsAddOnModalVisible(false)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss product suggestions"
          />
          <View style={styles.addOnModalCard}>
            <View style={styles.addOnModalHeader}>
              <View style={styles.addOnIconWrap}>
                <Ionicons name="sparkles" size={19} color="#168A4A" />
              </View>
              <Pressable
                onPress={() => setIsAddOnModalVisible(false)}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="Close suggestions"
                style={styles.addOnCloseButton}
              >
                <Ionicons name="close" size={19} color="#64748B" />
              </Pressable>
            </View>

            <Text style={styles.addOnTitle}>Complete your purchase</Text>
            <Text style={styles.addOnSubtitle}>
              Goes well with your recent add. Add an extra item if you need it.
            </Text>

            <View style={styles.addOnList}>
              {addOnSuggestions.map(suggestion => (
                <View key={suggestion.id} style={styles.addOnProductRow}>
                  {suggestion.image_url ? (
                    <Image
                      source={{ uri: suggestion.image_url }}
                      style={styles.addOnProductImage}
                      resizeMode="contain"
                    />
                  ) : (
                    <View style={[styles.addOnProductImage, styles.addOnProductFallback]}>
                      <Ionicons name="cube-outline" size={24} color="#94A3B8" />
                    </View>
                  )}
                  <View style={styles.addOnProductDetails}>
                    <Text numberOfLines={2} style={styles.addOnProductName}>{suggestion.name}</Text>
                    <Text style={styles.addOnProductPrice}>₹{Number(suggestion.price || 0).toFixed(0)}</Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      addToCart(suggestion);
                      setIsAddOnModalVisible(false);
                    }}
                    style={({ pressed }) => [styles.addOnAddButton, pressed && { opacity: 0.82 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${suggestion.name} to cart`}
                  >
                    <Ionicons name="add" size={17} color="#FFFFFF" />
                    <Text style={styles.addOnAddButtonText}>ADD</Text>
                  </Pressable>
                </View>
              ))}
            </View>

            <Pressable
              onPress={() => setIsAddOnModalVisible(false)}
              style={({ pressed }) => [styles.addOnSkipButton, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
            >
              <Text style={styles.addOnSkipText}>No thanks, continue shopping</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// --- STYLES ---
const styles =
  StyleSheet.create({
    addOnModalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.56)',
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 22,
      paddingVertical: 28,
    },
    addOnModalCard: {
      width: '100%',
      maxWidth: 440,
      backgroundColor: '#FFFFFF',
      borderRadius: 24,
      padding: 20,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 12 },
      shadowOpacity: 0.18,
      shadowRadius: 24,
      elevation: 16,
    },
    addOnModalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 14,
    },
    addOnIconWrap: {
      width: 40,
      height: 40,
      borderRadius: 14,
      backgroundColor: '#EAF8EF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    addOnCloseButton: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: '#F1F5F9',
      alignItems: 'center',
      justifyContent: 'center',
    },
    addOnTitle: {
      color: '#101828',
      fontSize: 21,
      lineHeight: 27,
      fontWeight: '900',
      letterSpacing: -0.55,
    },
    addOnSubtitle: {
      color: '#64748B',
      fontSize: 13,
      lineHeight: 19,
      marginTop: 5,
      marginBottom: 17,
    },
    addOnList: { gap: 10 },
    addOnProductRow: {
      minHeight: 88,
      flexDirection: 'row',
      alignItems: 'center',
      padding: 10,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: '#E7EDF0',
      backgroundColor: '#FBFDFC',
      gap: 10,
    },
    addOnProductImage: {
      width: 62,
      height: 62,
      borderRadius: 12,
      backgroundColor: '#FFFFFF',
      borderWidth: 1,
      borderColor: '#EEF2F4',
    },
    addOnProductFallback: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    addOnProductDetails: { flex: 1, minWidth: 0 },
    addOnProductName: {
      color: '#17212B',
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '700',
    },
    addOnProductPrice: {
      color: '#111827',
      fontSize: 15,
      fontWeight: '900',
      marginTop: 5,
    },
    addOnAddButton: {
      minWidth: 66,
      height: 38,
      paddingHorizontal: 10,
      borderRadius: 11,
      backgroundColor: '#168A4A',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    addOnAddButtonText: {
      color: '#FFFFFF',
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 0.4,
    },
    addOnSkipButton: {
      minHeight: 46,
      marginTop: 12,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 13,
      backgroundColor: '#F1F5F3',
    },
    addOnSkipText: {
      color: '#426252',
      fontSize: 13,
      fontWeight: '800',
    },
    container: { flex: 1, backgroundColor: '#F8FAFC' },

    topSectionContainer: {
      backgroundColor:
        '#F7F8FA',
      marginBottom: 8,
    },

    /*
     * BANNER
     *
     * The vendor uploads 1600 × 600.
     * This container follows exactly
     * the same 8:3 ratio.
     */
    carouselContainer: {
      width: SCREEN_WIDTH,
      height: BANNER_HEIGHT,
      position: 'relative',
      backgroundColor:
        '#F8FAFC',
      overflow: 'hidden',
    },

    bannerItemContainer: {
      width: SCREEN_WIDTH,
      height: BANNER_HEIGHT,
      position: 'relative',
      backgroundColor:
        '#F8FAFC',
      overflow: 'hidden',
    },

    /*
     * Full-width banner artwork.
     *
     * "contain" is intentional.
     * It prevents cropping.
     */
    bannerImage: {
      width: '100%',
      height: '100%',
    },

    /*
     * Kept only for compatibility
     * with the placeholder banner.
     *
     * Vendor banners no longer use
     * a dark overlay.
     */
    bannerGradientOverlay: {
      ...StyleSheet.absoluteFill,
      display: 'none',
    },

    placeholderBannerContainer: {
      width: '100%',
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
      paddingTop: 10,
    },

    placeholderBannerAvatar: {
      width: 64,
      height: 64,
      borderRadius: 32,
      borderWidth: 2,
      borderColor:
        '#FFFFFF33',
      marginBottom: 10,
    },

    placeholderBannerIconCircle: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor:
        '#1E293B',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 10,
      borderWidth: 1,
      borderColor:
        '#334155',
    },

    placeholderBannerText: {
      color: '#FFFFFF',
      fontSize: 18,
      fontWeight: '800',
      letterSpacing: -0.3,
    },

    // Header Actions
    bannerHeaderActions: {
      position: 'absolute',
      top: 44,
      left: 16,
      right: 16,
      flexDirection: 'row',
      justifyContent:
        'space-between',
      alignItems: 'center',
      zIndex: 10,
    },

    bannerRightActions: {
      flexDirection: 'row',
      gap: 10,
    },

    actionIconButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor:
        '#FFFFFFEE',
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#000',
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.12,
      shadowRadius: 4,
      elevation: 3,
    },

    // Pagination
    paginationContainer: {
      position: 'absolute',
      bottom: 14,
      alignSelf: 'center',
      flexDirection: 'row',
      gap: 6,
      alignItems: 'center',
      zIndex: 5,
    },

    paginationDot: {
      height: 6,
      borderRadius: 3,
    },

    paginationDotActive: {
      width: 18,
      backgroundColor:
        '#22CC71',
    },

    paginationDotInactive: {
      width: 6,
      backgroundColor:
        '#64748B80',
    },

    // Profile Glass Card
    profileCard: { backgroundColor: '#FFFFFF', borderRadius: 24, marginHorizontal: 14, marginTop: -24, padding: 18, shadowColor: '#0D0D0D', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.055, shadowRadius: 14, elevation: 4, borderWidth: 1, borderColor: '#EEF2F4' },

    cardHeaderRow: {
      flexDirection: 'row',
      justifyContent:
        'space-between',
      alignItems: 'flex-start',
    },

    avatarWrapper: {
      marginTop: -28,
    },

    avatar: {
      width: 58,
      height: 58,
      borderRadius: 16,
      backgroundColor:
        '#F8FAFC',
      borderWidth: 3,
      borderColor:
        '#FFFFFF',
    },

    avatarPlaceholder: {
      justifyContent:
        'center',
      alignItems: 'center',
      backgroundColor:
        '#22CC71',
    },

    avatarText: {
      color: '#FFF',
      fontSize: 22,
      fontWeight: '800',
    },

    statusBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 20,
      gap: 5,
    },

    statusDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },

    statusBadgeText: {
      fontSize: 12,
      fontWeight: '700',
    },

    storeNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 8,
    },

    storeName: {
      fontSize: 19,
      fontWeight: '800',
      color: '#0D0D0D',
      letterSpacing: -0.3,
    },

    verifiedBadge: {
      marginLeft: 6,
    },

    storeTagline: {
      fontSize: 13,
      color: '#64748B',
      fontWeight: '500',
      marginTop: 2,
    },

    closedWarningBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor:
        '#FEF2F2',
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      marginTop: 10,
    },

    closedWarningText: {
      color: '#991B1B',
      fontSize: 12,
      fontWeight: '600',
      flex: 1,
    },

    busyWarningBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor:
        '#FFF7ED',
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: 10,
      marginTop: 10,
    },

    busyWarningText: {
      color: '#9A3412',
      fontSize: 12,
      fontWeight: '600',
      flex: 1,
    },

    cardDivider: {
      height: 1,
      backgroundColor:
        '#F1F5F9',
      marginVertical: 12,
    },

    metricsContainer: {
      flexDirection: 'row',
      alignItems: 'center',
    },

    metricItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },

    metricItemText: {
      fontSize: 13,
      fontWeight: '700',
      color: '#334155',
    },

    metricDotSeparator: {
      width: 3,
      height: 3,
      borderRadius: 1.5,
      backgroundColor:
        '#CBD5E1',
      marginHorizontal: 10,
    },

    todayTimingsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 8,
    },

    todayTimingsText: {
      fontSize: 12,
      color: '#64748B',
      fontWeight: '500',
    },

    // Search Container
    searchContainer: {
      paddingHorizontal: 16,
      marginTop: 14,
      marginBottom: 6,
    },

    searchInner: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E7ECEF', paddingHorizontal: 14, height: 48, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.035, shadowRadius: 6, elevation: 1 },

    searchInput: {
      flex: 1,
      paddingHorizontal: 8,
      fontSize: 14,
      fontWeight: '500',
      color: '#0D0D0D',
    },

    // Category Chips
    categoriesList: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      gap: 8,
    },

    chip: { paddingHorizontal: 15, paddingVertical: 9, borderRadius: 16, borderWidth: 1 },

    chipSelected: {
      backgroundColor:
        '#22CC71',
      borderColor:
        '#22CC71',
    },

    chipInactive: {
      backgroundColor:
        '#FFFFFF',
      borderColor:
        '#E2E8F0',
    },

    chipPressed: {
      opacity: 0.8,
    },

    chipText: {
      color: '#475569',
      fontWeight: '600',
      fontSize: 13,
    },

    chipTextSelected: {
      color: '#FFFFFF',
      fontWeight: '700',
    },

    // Products Grid
    productsList: {
      paddingBottom: 110,
    },

    rowWrapper: {
      justifyContent:
        'space-between',
      paddingHorizontal: 16,
    },

    card: { backgroundColor: '#FFFFFF', borderRadius: 20, marginBottom: 14, width: CARD_WIDTH, borderWidth: 1, borderColor: '#E9EEF1', justifyContent: 'space-between', shadowColor: '#0D0D0D', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.035, shadowRadius: 10, elevation: 2 },

    cardInnerPressable: {
      width: '100%',
    },

    imageContainer: { height: 142, backgroundColor: '#FFFFFF', borderTopLeftRadius: 19, borderTopRightRadius: 19, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },

    productImage: {
      width: '100%',
      height: '100%',
    },

    productImagePlaceholder: {
      width: '100%',
      height: '100%',
      alignItems: 'center',
      justifyContent:
        'center',
    },

    variantCountBadge: {
      position: 'absolute',
      right: 8,
      bottom: 8,
      backgroundColor: '#FFFFFF',
      borderRadius: 14,
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderWidth: 1,
      borderColor: '#E2E8F0',
      elevation: 2,
    },
    variantCountText: {
      color: '#2563EB',
      fontSize: 10,
      fontWeight: '800',
    },

    stockBadge: {
      position: 'absolute',
      bottom: 6,
      left: 6,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 3,
      borderRadius: 6,
    },

    stockDot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
    },

    stockBadgeIn: {
      backgroundColor:
        '#E8FBF0',
    },

    stockBadgeLow: {
      backgroundColor:
        '#FFEDD5',
    },

    stockBadgeOut: {
      backgroundColor:
        '#FEE2E2',
    },

    stockStatusText: {
      fontSize: 9,
      fontWeight: '700',
    },

    discountBadge: {
      position: 'absolute',
      top: 6,
      left: 6,
      backgroundColor:
        '#22CC71',
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
    },

    discountText: {
      color: '#FFFFFF',
      fontSize: 9,
      fontWeight: '800',
    },

    cardContent: {
      padding: 10,
    },

    productName: {
      fontSize: 13,
      fontWeight: '600',
      color: '#0D0D0D',
      lineHeight: 17,
      minHeight: 34,
    },

    productVariantMeta: {
      marginTop: 3,
      color: '#64748B',
      fontSize: 11,
      lineHeight: 15,
      fontWeight: '600',
    },

    packOptionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 7,
    },

    packOption: {
      maxWidth: '100%',
      paddingHorizontal: 9,
      paddingVertical: 6,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: '#E2E8F0',
      backgroundColor: '#FFFFFF',
    },

    packOptionSelected: {
      borderColor: '#22CC71',
      backgroundColor: '#E8FBF0',
    },

    packOptionText: {
      color: '#475569',
      fontSize: 10,
      fontWeight: '700',
    },

    packOptionTextSelected: {
      color: '#166534',
    },

    priceRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 6,
      marginTop: 6,
    },

    productPrice: {
      fontSize: 15,
      fontWeight: '800',
      color: '#0D0D0D',
    },

    productMRP: {
      fontSize: 11,
      color: '#94A3B8',
      textDecorationLine:
        'line-through',
      fontWeight: '500',
    },

    actionRow: {
      paddingHorizontal: 10,
      paddingBottom: 10,
    },

    addToCartButton: { backgroundColor: '#16A34A', borderRadius: 12, minHeight: 36, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },

    addToCartButtonText: {
      color: '#FFFFFF',
      fontSize: 12,
      fontWeight: '800',
    },

    outOfStockBtn: {
      backgroundColor:
        '#F1F5F9',
      borderColor:
        '#E2E8F0',
    },

    outOfStockBtnText: {
      color: '#94A3B8',
    },

    alreadyInCartBtn: {
      backgroundColor:
        '#FFF1F2',
      borderColor:
        '#FDA4AF',
    },

    alreadyInCartBtnText: {
      color: '#E11D48',
    },

    // Floating Cart Bar
    floatingCartContainer: {
      position: 'absolute',
      bottom: 20,
      left: 16,
      right: 16,
      shadowColor: '#22CC71',
      shadowOffset: {
        width: 0,
        height: 6,
      },
      shadowOpacity: 0.3,
      shadowRadius: 12,
      elevation: 8,
    },

    floatingCartButton: { backgroundColor: '#16A34A', borderRadius: 18, minHeight: 58, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, shadowColor: '#16A34A', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.2, shadowRadius: 10, elevation: 6 },

    floatingCartDisabled: {
      backgroundColor:
        '#94A3B8',
    },

    floatingCartLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },

    cartIconWrapper: {
      width: 34,
      height: 34,
      borderRadius: 10,
      backgroundColor:
        '#FFFFFF',
      alignItems: 'center',
      justifyContent:
        'center',
      position: 'relative',
    },

    cartCountBadge: {
      position: 'absolute',
      top: -4,
      right: -4,
      backgroundColor:
        '#0D0D0D',
      borderRadius: 8,
      minWidth: 16,
      height: 16,
      alignItems: 'center',
      justifyContent:
        'center',
      paddingHorizontal: 3,
    },

    cartCountText: {
      color: '#FFFFFF',
      fontSize: 9,
      fontWeight: '800',
    },

    cartPriceText: {
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '800',
    },

    cartSubText: {
      color: '#E8FBF0',
      fontSize: 10,
      fontWeight: '500',
    },

    floatingCartRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },

    viewCartText: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '700',
    },

    // Empty State
    emptyStateContainer: {
      alignItems: 'center',
      justifyContent:
        'center',
      paddingVertical: 60,
      paddingHorizontal: 32,
    },

    emptyIconCircle: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor:
        '#F1F5F9',
      alignItems: 'center',
      justifyContent:
        'center',
      marginBottom: 12,
    },

    emptyTitle: {
      fontSize: 16,
      fontWeight: '800',
      color: '#0D0D0D',
    },

    emptySubText: {
      fontSize: 13,
      color: '#64748B',
      textAlign: 'center',
      marginTop: 4,
      lineHeight: 18,
    },

    // Skeleton Loaders
    skeletonBanner: {
      width: '100%',
      height: BANNER_HEIGHT,
    },

    skeletonAvatar: {
      width: 58,
      height: 58,
      borderRadius: 16,
      marginTop: -20,
    },

    skeletonBadge: {
      width: 60,
      height: 20,
      borderRadius: 10,
    },

    skeletonTitle: {
      width: '60%',
      height: 20,
      borderRadius: 4,
      marginTop: 12,
    },

    skeletonSubTitle: {
      width: '40%',
      height: 14,
      borderRadius: 4,
      marginTop: 8,
    },

    skeletonMetrics: {
      width: '100%',
      height: 24,
      borderRadius: 6,
      marginTop: 12,
    },

    skeletonGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      padding: 16,
      gap: 12,
      justifyContent:
        'space-between',
    },

    skeletonCard: {
      width: CARD_WIDTH,
      height: 220,
      borderRadius: 16,
    },
  });