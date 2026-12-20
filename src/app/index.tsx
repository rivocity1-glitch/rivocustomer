import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { supabase } from '../lib/supabase';
import { getUnreadCustomerNotificationCount } from '../services/notificationService';

interface Vendor {
  id: string;
  shop_name: string;
  avatar_url?: string | null;
  status: string;
  latitude?: number | null;
  longitude?: number | null;
  delivery_radius_km?: number | null;
}

function parseSettingsValue(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}; }
    catch { return {}; }
  }
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}
function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (value: number) => value * Math.PI / 180;
  const dLat = toRad(lat2-lat1);
  const dLon = toRad(lon2-lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

interface Category {
  id: string;
  name: string;
  parent_id: string | null;
}

interface Product {
  vendor_id: string;
  category_id: string;
}

const CATEGORY_ICON_MAP: Record<string, string> = {
  "Grocery & Staples": "basket-outline",
  "Fresh Produce": "nutrition-outline",
  "Dairy, Eggs & Bakery": "water-outline",
  "Snacks & Packaged Foods": "fast-food-outline",
  "Drinks & Beverages": "cafe-outline",
  "Meat, Fish & Seafood": "fish-outline",
  "Beauty & Personal Care": "sparkles-outline",
  "Health, Wellness & Pharmacy": "medkit-outline",
  "Baby & Kids": "happy-outline",
  "Household & Cleaning": "sparkles-outline",
  "Home & Living": "home-outline",
  "Furniture & Home Decor": "bed-outline",
  "Electronics & Appliances": "tv-outline",
  "Mobiles & Accessories": "phone-portrait-outline",
  "Fashion & Footwear": "shirt-outline",
  "Books, Stationery & Office": "book-outline",
  "Toys, Games & Hobbies": "game-controller-outline",
  "Sports & Fitness": "fitness-outline",
  "Automotive, Hardware & Tools": "car-outline",
  "Pet Supplies": "paw-outline",
  "Gifts, Flowers & Local Specialty": "gift-outline",
  "Other & Miscellaneous": "apps-outline",
};

export default function HomeScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const storeTileSize = Math.max(110, Math.floor((windowWidth - 32 - 12) / 2));
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoryMap, setCategoryMap] = useState<Record<string, string>>({});
  const [customerName, setCustomerName] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [customerCoords, setCustomerCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [globalMaxDeliveryRadius, setGlobalMaxDeliveryRadius] = useState(3);

  // Animation values
  const searchScale = useMemo(() => new Animated.Value(1), []);
  const searchShadow = useMemo(() => new Animated.Value(2), []);

  // Fetch unread notification count & subscribe to realtime changes
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;

    async function initNotificationListener() {
      const count = await getUnreadCustomerNotificationCount();
      setUnreadCount(count);

      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) return;

      const channelName = `home-notification-badge-${user.id}`;

      // 1. Remove any existing channel with the same topic
      const existingChannels = supabase.getChannels();
      const existingChannel = existingChannels.find((ch) => ch.topic === `realtime:${channelName}`);
      if (existingChannel) {
        supabase.removeChannel(existingChannel);
      }

      if (channel) {
        supabase.removeChannel(channel);
      }

      // 2. Create fresh channel & attach listeners BEFORE subscribe()
      channel = supabase
        .channel(channelName)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notifications',
            filter: `recipient_type=eq.customer`,
          },
          async () => {
            const updatedCount = await getUnreadCustomerNotificationCount();
            setUnreadCount(updatedCount);
          }
        );

      channel.subscribe();
    }

    initNotificationListener();

    return () => {
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  // Sync data refresh whenever the screen regains user focus
  useFocusEffect(
    useCallback(() => {
      let isMounted = true;

      async function syncHomeData() {
        try {
          setLoading(true);
          const {
            data: { user },
          } = await supabase.auth.getUser();

          // Store discovery is public and must not depend on a customer profile
          // being present. A missing/expired customer session must not hide stores.
          const profilePromise = user
            ? supabase.from('customers').select('customer_name').eq('auth_user_id', user.id).maybeSingle()
            : Promise.resolve({ data: null, error: null });
          const customerOwnerPromise = user
            ? supabase.from('customers').select('id').eq('auth_user_id', user.id).maybeSingle()
            : Promise.resolve({ data: null, error: null });
          const globalRadiusPromise = supabase
            .from('platform_settings')
            .select('setting_value')
            .eq('setting_key', 'delivery_config')
            .maybeSingle();

          // Keep public store discovery independent from customer-only profile data.
          const [profileResult, categoryResult, vendorResult, unreadCountResult, customerOwnerResult, globalRadiusResult] = await Promise.all([
            profilePromise,
            supabase.from('product_categories').select('id, name, parent_id').eq('status', 'active').order('display_order', { ascending: true }),
            supabase.rpc('get_customer_stores'),
            getUnreadCustomerNotificationCount(),
            customerOwnerPromise,
            globalRadiusPromise,
          ]);

          if (customerOwnerResult.data?.id) {
            const { data: defaultAddress } = await supabase
              .from('customer_addresses')
              .select('latitude, longitude')
              .eq('customer_id', customerOwnerResult.data.id)
              .eq('is_default', true)
              .maybeSingle();
            if (defaultAddress?.latitude != null && defaultAddress?.longitude != null) {
              setCustomerCoords({ latitude: Number(defaultAddress.latitude), longitude: Number(defaultAddress.longitude) });
            } else setCustomerCoords(null);
          } else setCustomerCoords(null);

          if (!isMounted) return;

          const deliverySettings = parseSettingsValue(globalRadiusResult.data?.setting_value);
          const configuredRadius = Number(deliverySettings.max_auto_distance);
          setGlobalMaxDeliveryRadius(Number.isFinite(configuredRadius) && configuredRadius > 0 ? configuredRadius : 3);

          if (profileResult.error) {
            console.warn('Customer name could not be loaded:', profileResult.error.message);
          } else if (profileResult.data) {
            setCustomerName(profileResult.data.customer_name || '');
          }

          const catData = (categoryResult.data || []) as Category[];
          const categoriesById = new Map<string, Category>(catData.map(category => [category.id, category] as const));
          const rootCategories = catData.filter(category => !category.parent_id);
          setCategories(rootCategories);
          const map: Record<string, string> = {};
          catData.forEach(category => {
            const root = category.parent_id ? categoriesById.get(category.parent_id) : category;
            if (root) map[category.id] = root.name;
          });
          setCategoryMap(map);

          if (vendorResult.error) {
            console.error('Customer store discovery failed:', vendorResult.error.message);
            setVendors([]);
          }

          const vendorData = vendorResult.data || [];
          const parsedVendors = vendorData.map((v: any) => ({
            ...v,
            avatar_url: v.avatar_url || null,
          }));

          // vendor_profiles is owner-only under RLS. Fetch only public location fields
          // through the narrowly scoped customer RPC.
          if (parsedVendors.length > 0) {
            const { data: locationRows, error: locationError } = await supabase.rpc(
              'get_customer_store_locations',
              { p_vendor_ids: parsedVendors.map((vendor: Vendor) => vendor.id) }
            );
            if (locationError) {
              console.warn('Store locations could not be loaded:', locationError.message);
            } else {
              const locationsByVendor = new Map(
                (locationRows || []).map((row: any) => [String(row.vendor_id), row])
              );
              parsedVendors.forEach((vendor: Vendor) => {
                const location: any = locationsByVendor.get(String(vendor.id));
                vendor.latitude = location?.latitude != null ? Number(location.latitude) : null;
                vendor.longitude = location?.longitude != null ? Number(location.longitude) : null;
                vendor.delivery_radius_km = location?.delivery_radius_km != null
                  ? Number(location.delivery_radius_km)
                  : null;
              });
            }
          }
          setVendors(parsedVendors);
          setUnreadCount(unreadCountResult);

          // Only fetch in-stock active products belonging to approved vendors.
          // These are the only products needed to decide category-to-store matching.
          const vendorIds = parsedVendors.map((vendor: Vendor) => vendor.id);
          if (vendorIds.length === 0) {
            setProducts([]);
          } else {
            const { data: prodData, error: productError } = await supabase
              .from('products')
              .select('vendor_id, category_id')
              .in('vendor_id', vendorIds)
              .eq('status', 'active')
              .gt('stock', 0);

            if (productError) {
              console.warn('Store categories could not be refreshed:', productError.message);
            } else if (isMounted) {
              setProducts(prodData || []);
            }
          }
        } catch (error) {
          console.error('Error refreshing home data:', error);
        } finally {
          if (isMounted) setLoading(false);
        }
      }

      syncHomeData();

      return () => {
        isMounted = false;
      };
    }, [])
  );

  const visibleCategories = useMemo(() => {
    const availableRootNames = new Set(
      products.map(product => categoryMap[product.category_id]).filter(Boolean)
    );
    return categories.filter(category => availableRootNames.has(category.name));
  }, [categories, products, categoryMap]);

  const handleCategoryPress = (categoryName: string) => {
    if (selectedCategory === categoryName) {
      setSelectedCategory(null);
    } else {
      setSelectedCategory(categoryName);
    }
  };

  const filteredVendors = useMemo(() => {
    return vendors.filter((vendor) => {
      const matchesSearch = vendor.shop_name?.toLowerCase().includes(searchQuery.toLowerCase());

      if (!selectedCategory) {
        return matchesSearch;
      }

      const hasMatchingProduct = products.some((product) => {
        const productCategoryName = categoryMap[product.category_id];
        return product.vendor_id === vendor.id && productCategoryName === selectedCategory;
      });

      return matchesSearch && hasMatchingProduct;
    });
  }, [vendors, searchQuery, selectedCategory, products, categoryMap]);

  const getVendorDeliveryStatus = (vendor: Vendor) => {
    if (!customerCoords || vendor.latitude == null || vendor.longitude == null) {
      return { distanceKm: null as number | null, isOutOfRange: false };
    }
    const distanceKm = calculateDistanceKm(customerCoords.latitude, customerCoords.longitude, vendor.latitude, vendor.longitude);
    const vendorRadius = vendor.delivery_radius_km != null && vendor.delivery_radius_km > 0 ? vendor.delivery_radius_km : globalMaxDeliveryRadius;
    const allowedRadius = Math.min(globalMaxDeliveryRadius, vendorRadius);
    return { distanceKm, isOutOfRange: distanceKm > allowedRadius };
  };

  const getInitials = (name?: string) => {
    if (!name) return 'S';
    const cleanName = name.replace(/[0-9]/g, '').trim();
    if (!cleanName) return 'S';

    const parts = cleanName.split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return cleanName.slice(0, 2).toUpperCase();
  };

  const handleSearchFocus = () => {
    Animated.parallel([
      Animated.timing(searchScale, {
        toValue: 1.015,
        duration: 200,
        useNativeDriver: false,
      }),
      Animated.timing(searchShadow, {
        toValue: 6,
        duration: 200,
        useNativeDriver: false,
      }),
    ]).start();
  };

  const handleSearchBlur = () => {
    Animated.parallel([
      Animated.timing(searchScale, {
        toValue: 1,
        duration: 200,
        useNativeDriver: false,
      }),
      Animated.timing(searchShadow, {
        toValue: 2,
        duration: 200,
        useNativeDriver: false,
      }),
    ]).start();
  };

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.contentContainer} showsVerticalScrollIndicator={false}>
        
        {/* Top Profile & Notification Header */}
        <View style={styles.topHeader}>
          <View>
            <View style={styles.brandBadge}>
              <Text style={styles.brandBadgeText}>RIVO INSTANT</Text>
            </View>
            <Text style={styles.greetingText}>
              Hello, {customerName || 'Customer'}
            </Text>
            <Text style={styles.subGreetingText}>Let's find your favorite store</Text>
          </View>

          {/* Action Icons Wrapper */}
          <View style={styles.headerActionsWrapper}>
            {/* Notification Bell Button */}
            <TouchableOpacity
              onPress={() => router.push('/notifications')}
              style={styles.bellIconButton}
              activeOpacity={0.7}
            >
              <Ionicons name="notifications-outline" size={22} color="#0D0D0D" />
              {unreadCount > 0 && (
                <View style={styles.badgeContainer}>
                  <Text style={styles.badgeText}>
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </Text>
                </View>
              )}
            </TouchableOpacity>

            {/* Profile Avatar Button */}
            <Pressable onPress={() => router.push('/profile')} style={styles.profileIconButton}>
              <View style={styles.profileInnerRing}>
                <Text style={styles.profileIconText}>
                  {getInitials(customerName || 'Customer')}
                </Text>
              </View>
            </Pressable>
          </View>
        </View>

        {/* Animated Search Engine Box */}
        <Animated.View
          style={[
            styles.searchContainer,
            {
              transform: [{ scale: searchScale }],
              elevation: searchShadow,
              shadowRadius: searchShadow.interpolate({
                inputRange: [2, 6],
                outputRange: [6, 16],
              }),
              shadowOpacity: searchShadow.interpolate({
                inputRange: [2, 6],
                outputRange: [0.05, 0.12],
              }),
            },
          ]}
        >
          <View style={styles.searchIconWrapper}>
            <Ionicons name="search" size={20} color="#94A3B8" />
          </View>
          <TextInput
            placeholder="Search stores, markets or shops..."
            placeholderTextColor="#94A3B8"
            value={searchQuery}
            onChangeText={setSearchQuery}
            onFocus={handleSearchFocus}
            onBlur={handleSearchBlur}
            style={styles.searchInput}
          />
        </Animated.View>

        {/* Categories Section */}
        <View style={styles.sectionContainer}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Explore Categories</Text>
            <Text style={styles.sectionSubtitle}>Curated for you</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalGap}>
            <Pressable
              onPress={() => setSelectedCategory(null)}
              style={({ pressed }) => [
                styles.categoryChip,
                selectedCategory === null && styles.categoryChipSelected,
                pressed && styles.chipPressed,
              ]}
            >
              <Ionicons
                name="grid-outline"
                size={16}
                color={selectedCategory === null ? '#FFFFFF' : '#475569'}
              />
              <Text style={[styles.categoryChipText, selectedCategory === null && styles.categoryChipTextSelected]}>
                All Stores
              </Text>
            </Pressable>

            {visibleCategories.map((category) => {
              const isSelected = selectedCategory === category.name;
              return (
                <Pressable
                  key={category.id}
                  onPress={() => handleCategoryPress(category.name)}
                  style={({ pressed }) => [
                    styles.categoryChip,
                    isSelected && styles.categoryChipSelected,
                    pressed && styles.chipPressed,
                  ]}
                >
                  <Ionicons
                    name={(CATEGORY_ICON_MAP[category.name] || "cube-outline") as any}
                    size={16}
                    color={isSelected ? '#FFFFFF' : '#475569'}
                  />
                  <Text style={[styles.categoryChipText, isSelected && styles.categoryChipTextSelected]}>
                    {category.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Featured Stores Section */}
        <View style={styles.sectionContainer}>
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Featured Stores</Text>
            <Text style={styles.storeCountBadge}>{filteredVendors.length} Available</Text>
          </View>

          {loading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color="#22CC71" />
              <Text style={styles.loadingText}>Curating nearby stores...</Text>
            </View>
          ) : filteredVendors.length === 0 ? (
            <View style={styles.emptyStateContainer}>
              <View style={styles.emptyIconContainer}>
                <Ionicons name="storefront-outline" size={32} color="#94A3B8" />
              </View>
              <Text style={styles.emptyStateTitle}>
                {searchQuery ? 'No matching stores' : 'No stores found'}
              </Text>
              <Text style={styles.emptyStateSubtext}>
                {searchQuery ? 'Try checking your spelling or search another item' : 'There are no active vendors for this category right now.'}
              </Text>
            </View>
          ) : (
            <View style={styles.storesGrid}>
              {filteredVendors.map((vendor) => (
                <Pressable
                  key={vendor.id}
                  onPress={() => router.push(`/store/${vendor.id}` as any)}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${vendor.shop_name}`}
                  style={({ pressed }) => [
                    styles.storeCard,
                    { width: storeTileSize },
                    pressed && styles.pressedCard,
                  ]}
                >
                  <View style={[styles.storeImageFrame, { width: storeTileSize, height: Math.round(storeTileSize * 0.68) }]}>
                    {vendor.avatar_url ? (
                      <Image
                        source={{ uri: vendor.avatar_url }}
                        style={styles.storeAvatar}
                        resizeMode="cover"
                        accessibilityLabel={`${vendor.shop_name} store image`}
                      />
                    ) : (
                      <View style={styles.avatarPlaceholder}>
                        <Text style={styles.avatarPlaceholderText}>{getInitials(vendor.shop_name)}</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.storeNameText} numberOfLines={2}>
                    {vendor.shop_name}
                  </Text>
                  {(() => {
                    const delivery = getVendorDeliveryStatus(vendor);
                    if (delivery.distanceKm == null) return null;
                    return (
                      <Text style={[styles.deliveryStatusText, delivery.isOutOfRange && styles.deliveryStatusOutOfRange]}>
                        {delivery.isOutOfRange
                          ? `Out of delivery range • ${delivery.distanceKm.toFixed(1)} km away`
                          : `${delivery.distanceKm.toFixed(1)} km away`}
                      </Text>
                    );
                  })()}
                </Pressable>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      {/* Sticky Bottom Navigation Tab Bar */}
      <View style={styles.bottomTabBar}>
        <Pressable onPress={() => router.push('/')} style={styles.tabItem}>
          <View style={[styles.tabIconIndicator, styles.tabIconIndicatorActive]}>
            <Ionicons name="home-outline" size={22} color="#22CC71" />
          </View>
          <Text style={[styles.tabText, styles.tabActiveText]}>Home</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/orders' as any)} style={styles.tabItem}>
          <View style={styles.tabIconIndicator}>
            <Ionicons name="receipt-outline" size={22} color="#94A3B8" />
          </View>
          <Text style={styles.tabText}>Orders</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/cart' as any)} style={styles.tabItem}>
          <View style={styles.tabIconIndicator}>
            <Ionicons name="cart-outline" size={22} color="#94A3B8" />
          </View>
          <Text style={styles.tabText}>Cart</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/profile')} style={styles.tabItem}>
          <View style={styles.tabIconIndicator}>
            <Ionicons name="person-outline" size={22} color="#94A3B8" />
          </View>
          <Text style={styles.tabText}>Profile</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  contentContainer: { paddingTop: 52, paddingHorizontal: 16, paddingBottom: 120 },
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  headerActionsWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bellIconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F7F8FA',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    borderWidth: 1,
    borderColor: '#EAEFF3',
    shadowColor: '#0D0D0D',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  badgeContainer: {
    position: 'absolute',
    top: -2,
    right: -2,
    backgroundColor: '#E53935',
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  brandBadge: {
    backgroundColor: '#A8E63A25',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    alignSelf: 'flex-start',
    marginBottom: 4,
  },
  brandBadgeText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#22CC71',
    letterSpacing: 1,
  },
  greetingText: { fontSize: 25, fontWeight: '900', color: '#0D0D0D', letterSpacing: -0.8 },
  subGreetingText: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 1,
    fontWeight: '500',
  },
  profileIconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F7F8FA',
    padding: 2,
    shadowColor: '#0D0D0D',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
  },
  profileInnerRing: {
    flex: 1,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#22CC71',
  },
  profileIconText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0D0D0D',
  },
  searchContainer: { flexDirection: 'row', alignItems: 'center', minHeight: 54, marginBottom: 26, backgroundColor: '#FFFFFF', borderRadius: 18, borderWidth: 1, borderColor: '#E7ECEF', shadowColor: '#0D0D0D', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.045, shadowRadius: 10, elevation: 2 },
  searchIconWrapper: {
    paddingLeft: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  searchInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 14,
    fontSize: 15,
    fontWeight: '500',
    color: '#0D0D0D',
  },
  sectionContainer: {
    marginBottom: 28,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: 14,
  },
  sectionTitle: { fontSize: 18, fontWeight: '900', color: '#0D0D0D', letterSpacing: -0.4 },
  sectionSubtitle: {
    fontSize: 12,
    color: '#22CC71',
    fontWeight: '700',
  },
  storeCountBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
    backgroundColor: '#F7F8FA',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  horizontalGap: {
    gap: 8,
    paddingBottom: 4,
    paddingHorizontal: 2,
  },
  categoryChip: { flexDirection: 'row', gap: 7, backgroundColor: '#FFFFFF', paddingHorizontal: 15, paddingVertical: 11, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E8EDF1' },
  categoryChipSelected: { backgroundColor: '#16A34A', borderColor: '#16A34A', shadowColor: '#16A34A', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.16, shadowRadius: 7, elevation: 3 },
  chipPressed: {
    transform: [{ scale: 0.96 }],
    opacity: 0.9,
  },
  categoryChipText: {
    fontWeight: '700',
    color: '#475569',
    fontSize: 13,
  },
  categoryChipTextSelected: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  storesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    columnGap: 12,
    rowGap: 16,
  },
  storeCard: { alignItems: 'stretch', marginBottom: 2, backgroundColor: '#FFFFFF', borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#E8EDF1', paddingBottom: 12 },
  pressedCard: {
    opacity: 0.88,
    transform: [{ scale: 0.975 }],
  },
  storeImageFrame: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE7E1',
    shadowColor: '#0D0D0D',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.07,
    shadowRadius: 8,
    elevation: 3,
  },
  storeAvatar: {
    width: '100%',
    height: '100%',
    backgroundColor: '#E9EEF2',
  },
  avatarPlaceholder: {
    flex: 1,
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#22CC71',
  },
  avatarPlaceholderText: {
    color: '#FFFFFF',
    fontSize: 38,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  deliveryStatusText: { marginTop: 4, fontSize: 11, fontWeight: '600', color: '#16A34A' },
  deliveryStatusOutOfRange: { color: '#DC2626' },
  storeNameText: {
    marginTop: 9,
    paddingHorizontal: 10,
    fontSize: 13,
    fontWeight: '800',
    color: '#0D0D0D',
    textAlign: 'left',
    width: '100%',
    lineHeight: 18,
    letterSpacing: 0.1,
  },
  loadingContainer: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: 12,
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
  emptyIconContainer: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#EAEFF3',
  },
  emptyStateContainer: {
    backgroundColor: '#F7F8FA',
    padding: 32,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    marginTop: 4,
  },
  emptyStateTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0D0D0D',
    textAlign: 'center',
  },
  emptyStateSubtext: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    paddingHorizontal: 12,
    lineHeight: 16,
  },
  bottomTabBar: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 88, backgroundColor: '#FFFFFF', borderTopWidth: 1, borderTopColor: '#EDF1F3', flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingBottom: 20, shadowColor: '#0D0D0D', shadowOffset: { width: 0, height: -6 }, shadowOpacity: 0.045, shadowRadius: 16, elevation: 12 },
  tabItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 8,
    flex: 1,
  },
  tabIconIndicator: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
    borderRadius: 8,
  },
  tabIconIndicatorActive: {
    transform: [{ scale: 1.1 }],
  },
  tabText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#94A3B8',
  },
  tabActiveText: {
    color: '#22CC71',
    fontWeight: '800',
  },
});