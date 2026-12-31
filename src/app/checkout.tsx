import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Animated,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { addToCart, cart, CartItem, clearCart, removeVendorFromCart, subscribeCart } from '../lib/cart';
import { getCartRecommendations } from '../lib/recommendations';
import { supabase } from '../lib/supabase';
import { calculateBilling, DeliveryConfig } from '../utils/billing';
import { calculateDistance } from '../utils/distance';

interface SavedAddress {
  id?: string;
  address_line1: string;
  address_line2: string;
  landmark: string;
  city: string;
  state: string;
  pin_code: string;
  latitude?: number | null;
  longitude?: number | null;
}

interface VendorData {
  vendorId: string;
  storeName: string;
  latitude: number | null;
  longitude: number | null;
  deliveryRadiusKm: number | null;
  planName: string;
  commissionPercent: number;
}

interface VendorOrderGroup {
  vendorId: string;
  storeName: string;
  items: CartItem[];
  subtotal: number;
  distanceKm: number | null;
  deliveryRadiusKm: number;
  isOutOfRange: boolean;
  billing: ReturnType<typeof calculateBilling>;
}

interface CreatedVendorOrderSummary {
  orderId: string;
  orderNumber: string;
  storeName: string;
  totalAmount: number;
  savingsAmount: number;
  otp: string;
}

export default function CheckoutScreen() {
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [customerId, setCustomerId] = useState<string | null>(null);

  const [address, setAddress] = useState<SavedAddress | null>(null);
  const [loading, setLoading] = useState(true);

  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);

  const [showAddressForm, setShowAddressForm] = useState(false);

  const [formAddress, setFormAddress] = useState<SavedAddress>({
    address_line1: '',
    address_line2: '',
    landmark: '',
    city: '',
    state: '',
    pin_code: '',
    latitude: null,
    longitude: null,
  });

  const [createdOrders, setCreatedOrders] = useState<
    CreatedVendorOrderSummary[] | null
  >(null);
  const [cartItems, setCartItems] = useState<CartItem[]>(cart.map(item => ({ ...item })));
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);
  const [recommendationProducts, setRecommendationProducts] = useState<any[]>([]);
  const [showFinalReminder, setShowFinalReminder] = useState(false);
  const placeOrderLockRef = useRef(false);

  useEffect(() => subscribeCart(() => {
    setCartItems(cart.map(item => ({ ...item })));
  }), []);

  const [platformFee, setPlatformFee] = useState(0);
  const [deliveryConfig, setDeliveryConfig] =
    useState<DeliveryConfig | null>(null);
  const [globalMaxDeliveryRadius, setGlobalMaxDeliveryRadius] = useState(3);

  const [vendorDataMap, setVendorDataMap] = useState<
    Record<string, VendorData>
  >({});

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.95)).current;
  const checkmarkBounce = useRef(new Animated.Value(0)).current;

  /*
   * SUCCESS ANIMATION
   */
  useEffect(() => {
    if (createdOrders !== null) {
      fadeAnim.setValue(0);
      scaleAnim.setValue(0.95);
      checkmarkBounce.setValue(0);

      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 400,
          useNativeDriver: true,
        }),
        Animated.timing(scaleAnim, {
          toValue: 1,
          duration: 400,
          useNativeDriver: true,
        }),
        Animated.spring(checkmarkBounce, {
          toValue: 1,
          friction: 4,
          tension: 40,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [createdOrders, fadeAnim, scaleAnim, checkmarkBounce]);

  /*
   * GROUP CART ITEMS BY VENDOR
   *
   * Every unique vendor gets one order.
   */
  const vendorOrderGroups: VendorOrderGroup[] = useMemo(() => {
    const groups = new Map<string, CartItem[]>();

    cartItems.forEach(item => {
      if (!item.vendor_id) {
        return;
      }

      const vendorId = String(item.vendor_id);

      const existingItems = groups.get(vendorId) ?? [];

      existingItems.push(item);

      groups.set(vendorId, existingItems);
    });

    const result: VendorOrderGroup[] = [];

    groups.forEach((items, vendorId) => {
      const vendorInfo = vendorDataMap[vendorId];

      const storeName =
        vendorInfo?.storeName?.trim() || 'Partner Store';

      let distanceKm: number | null = null;

      if (
        address?.latitude != null &&
        address?.longitude != null &&
        vendorInfo?.latitude != null &&
        vendorInfo?.longitude != null
      ) {
        distanceKm = calculateDistance(
          Number(vendorInfo.latitude),
          Number(vendorInfo.longitude),
          Number(address.latitude),
          Number(address.longitude)
        );
      }

      const commissionPercent = Number.isFinite(
        Number(vendorInfo?.commissionPercent)
      )
        ? Number(vendorInfo?.commissionPercent)
        : 5;

      const vendorLimit = vendorInfo?.deliveryRadiusKm ?? globalMaxDeliveryRadius;
      const effectiveLimit = Math.min(globalMaxDeliveryRadius, vendorLimit);
      const isOutOfRange = distanceKm != null && distanceKm > effectiveLimit;

      const billing = calculateBilling({
        cartItems: items,
        distanceKm,
        platformFee,
        commissionPercent,
        deliveryConfig,
      });

      const subtotal = items.reduce((sum, item) => {
        const unit = String(item.quantity_unit || '').toLowerCase();
        const conversion = unit === 'gm' || unit === 'ml' ? 0.001 : 1;
        const quantityMultiplier = item.allow_loose_quantity ? Number(item.quantity || 0) * conversion : Number(item.quantity || 0);
        return sum + Number(item.price || 0) * quantityMultiplier;
      }, 0);

      result.push({
        vendorId,
        storeName,
        items,
        subtotal,
        distanceKm,
        deliveryRadiusKm: effectiveLimit,
        isOutOfRange,
        billing,
      });
    });

    return result;
  }, [
    cartItems,
    vendorDataMap,
    address,
    platformFee,
    deliveryConfig,
    globalMaxDeliveryRadius,
  ]);

  const selectedVendorGroup = vendorOrderGroups.find(
    group => group.vendorId === selectedVendorId
  ) ?? vendorOrderGroups[0] ?? null;

  useEffect(() => {
    let cancelled = false;
    async function loadFinalReminderProducts() {
      const vendorId = selectedVendorGroup?.vendorId;
      if (!vendorId) {
        setRecommendationProducts([]);
        return;
      }
      const { data, error } = await supabase
        .from('products')
        .select('id,name,brand,description,price,mrp,image_url,stock,status,vendor_id,category_id')
        .eq('vendor_id', vendorId)
        .eq('status', 'active')
        .gt('stock', 0)
        .order('name', { ascending: true })
        .limit(300);
      if (cancelled) return;
      if (error) {
        console.warn('Final checkout suggestions could not be loaded:', error.message);
        setRecommendationProducts([]);
      } else {
        setRecommendationProducts(data || []);
      }
    }
    loadFinalReminderProducts();
    return () => { cancelled = true; };
  }, [selectedVendorGroup?.vendorId]);

  const finalReminderRecommendations = useMemo(
    () => selectedVendorGroup
      ? getCartRecommendations(selectedVendorGroup.items as any[], recommendationProducts, 6)
      : [],
    [selectedVendorGroup, recommendationProducts]
  );

  useEffect(() => {
    let cancelled = false;
    async function refreshVendorData() {
      const uniqueVendorIds = Array.from(new Set(
        cartItems.map(item => item.vendor_id ? String(item.vendor_id) : null)
          .filter((value): value is string => Boolean(value))
      ));

      if (!uniqueVendorIds.length) {
        setVendorDataMap({});
        return;
      }

      const { data: locationRows, error: locationError } = await supabase.rpc(
        'get_customer_store_locations',
        { p_vendor_ids: uniqueVendorIds }
      );
      if (cancelled) return;
      if (locationError) {
        console.error('Could not load cart vendor locations:', locationError);
      }

      const locationsByVendor = new Map(
        (locationRows || []).map((row: any) => [String(row.vendor_id), row])
      );
      const nextMap: Record<string, VendorData> = {};

      await Promise.all(uniqueVendorIds.map(async vendorId => {
        const vendorLocation: any = locationsByVendor.get(vendorId);
        let commissionPercent = 5;
        let planName = 'free';

        const { data: subscription, error: subscriptionError } = await supabase
          .from('subscriptions')
          .select('plan_name, commission_percent')
          .eq('vendor_id', vendorId)
          .eq('status', 'active')
          .order('end_date', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (subscriptionError) {
          console.error(`Could not load subscription for ${vendorId}:`, subscriptionError);
        }
        if (subscription?.plan_name) planName = String(subscription.plan_name).toLowerCase();
        if (subscription?.commission_percent != null) {
          const value = Number(subscription.commission_percent);
          if (Number.isFinite(value) && value >= 0) commissionPercent = value;
        }

        nextMap[vendorId] = {
          vendorId,
          storeName: vendorLocation?.store_name || 'Partner Store',
          latitude: vendorLocation?.latitude != null ? Number(vendorLocation.latitude) : null,
          longitude: vendorLocation?.longitude != null ? Number(vendorLocation.longitude) : null,
          deliveryRadiusKm: vendorLocation?.delivery_radius_km != null && Number(vendorLocation.delivery_radius_km) > 0
            ? Number(vendorLocation.delivery_radius_km)
            : null,
          planName,
          commissionPercent,
        };
      }));

      if (!cancelled) setVendorDataMap(nextMap);
    }

    refreshVendorData().catch(error => {
      console.error('Could not refresh multi-vendor checkout data:', error);
    });
    return () => { cancelled = true; };
  }, [cartItems]);


  useEffect(() => {
    if (!vendorOrderGroups.length) {
      setSelectedVendorId(null);
      return;
    }
    if (!selectedVendorId || !vendorOrderGroups.some(group => group.vendorId === selectedVendorId)) {
      setSelectedVendorId(vendorOrderGroups[0].vendorId);
    }
  }, [vendorOrderGroups, selectedVendorId]);

  /*
   * AGGREGATED CUSTOMER BILL
   */
  const aggregateBilling = useMemo(() => {
    let itemsTotal = 0;
    let deliveryFee = 0;
    let totalPlatformFee = 0;
    let grandTotal = 0;
    let gstIncluded = 0;

    vendorOrderGroups.forEach(group => {
      itemsTotal += Number(group.billing.itemsTotal || 0);
      deliveryFee += Number(group.billing.deliveryFee || 0);
      totalPlatformFee += Number(group.billing.platformFee || 0);
      grandTotal += Number(group.billing.grandTotal || 0);

      group.items.forEach(item => {
        const unit = String(item.quantity_unit || '').toLowerCase();
        const conversion = unit === 'gm' || unit === 'ml' ? 0.001 : 1;
        const quantity = item.allow_loose_quantity
          ? Number(item.quantity || 0) * conversion
          : Number(item.quantity || 0);
        const itemInclusiveTotal = Number(item.price || 0) * quantity;
        const gstRate = Number(item.gst_rate || 0);
        if (gstRate > 0) {
          gstIncluded += itemInclusiveTotal - itemInclusiveTotal / (1 + gstRate / 100);
        }
      });
    });

    return {
      itemsTotal,
      deliveryFee,
      platformFee: totalPlatformFee,
      gstIncluded: Number(gstIncluded.toFixed(2)),
      grandTotal,
    };
  }, [vendorOrderGroups]);

  /*
   * LOAD CHECKOUT DATA
   */
  useEffect(() => {
    loadCheckoutDetails();
  }, []);

  async function loadCheckoutDetails() {
    try {
      setLoading(true);

      /*
       * PLATFORM FEE
       */
      const { data: feeSettings, error: feeSettingsError } =
        await supabase
          .from('platform_settings')
          .select('setting_value')
          .eq('setting_key', 'platform_fee')
          .maybeSingle();

      if (feeSettingsError) {
        console.error(
          'Error loading platform fee:',
          feeSettingsError
        );

        setPlatformFee(0);
      } else if (
        feeSettings?.setting_value !== null &&
        feeSettings?.setting_value !== undefined
      ) {
        const fixedPlatformFee = Number(
          feeSettings.setting_value
        );

        setPlatformFee(
          Number.isFinite(fixedPlatformFee) &&
            fixedPlatformFee >= 0
            ? fixedPlatformFee
            : 0
        );
      } else {
        setPlatformFee(0);
      }

      /*
       * DELIVERY CONFIG
       */
      const {
        data: deliverySettings,
        error: deliverySettingsError,
      } = await supabase
        .from('platform_settings')
        .select('setting_value')
        .eq('setting_key', 'delivery_config')
        .maybeSingle();

      if (deliverySettingsError) {
        console.error(
          'Error loading delivery configuration:',
          deliverySettingsError
        );
      }

      if (
        deliverySettings?.setting_value !== null &&
        deliverySettings?.setting_value !== undefined
      ) {
        try {
          const parsedDelivery =
            typeof deliverySettings.setting_value === 'string'
              ? JSON.parse(deliverySettings.setting_value)
              : deliverySettings.setting_value;

          setDeliveryConfig({
            base_customer_fee: Number(parsedDelivery?.base_customer_fee ?? 0),
            customer_increment: Number(parsedDelivery?.customer_increment ?? 0),
            base_rider_earning: Number(parsedDelivery?.base_rider_earning ?? 0),
            rider_increment: Number(parsedDelivery?.rider_increment ?? 0),
            base_distance: Number(parsedDelivery?.base_distance ?? 0),
            max_auto_distance: Number(parsedDelivery?.max_auto_distance ?? 0),
          });

          // The live project stores the global checkout radius inside delivery_config.
          // Do not query the non-existent platform_config table.
          const configuredRadius = Number(parsedDelivery?.max_auto_distance);
          if (Number.isFinite(configuredRadius) && configuredRadius > 0) {
            setGlobalMaxDeliveryRadius(configuredRadius);
          }
        } catch (error) {
          console.error(
            'Error parsing delivery configuration:',
            error
          );

          setDeliveryConfig(null);
        }
      }

      /*
       * AUTHENTICATION
       */
      const { data: authData, error: userError } =
        await supabase.auth.getUser();

      const user = authData?.user ?? null;

      if (userError || !user) {
        Alert.alert(
          'Login Required',
          'Please login before placing an order.'
        );

        router.replace('/login');

        return;
      }

      setAuthUserId(user.id);

      /*
       * CUSTOMER
       */
      const { data: customer, error: customerError } =
        await supabase
          .from('customers')
          .select('id, customer_name, phone')
          .eq('auth_user_id', user.id)
          .maybeSingle();

      if (customerError) {
        console.error(
          'Error loading customer:',
          customerError
        );
      }

      if (customer) {
        setCustomerId(String(customer.id));
        setCustomerName(customer.customer_name || '');
        setPhone(customer.phone || '');

        /*
         * DEFAULT ADDRESS
         */
        const {
          data: addressData,
          error: addressError,
        } = await supabase
          .from('customer_addresses')
          .select(
            'id, address_line1, address_line2, landmark, city, state, pin_code, latitude, longitude'
          )
          .eq('customer_id', customer.id)
          .eq('is_default', true)
          .maybeSingle();

        if (addressError) {
          console.error(
            'Error loading address:',
            addressError
          );
        }

        if (addressData) {
          setAddress({
            id: addressData.id,
            address_line1:
              addressData.address_line1 || '',
            address_line2:
              addressData.address_line2 || '',
            landmark: addressData.landmark || '',
            city: addressData.city || '',
            state: addressData.state || '',
            pin_code: addressData.pin_code || '',
            latitude:
              addressData.latitude !== null &&
              addressData.latitude !== undefined
                ? Number(addressData.latitude)
                : null,
            longitude:
              addressData.longitude !== null &&
              addressData.longitude !== undefined
                ? Number(addressData.longitude)
                : null,
          });
        }
      }

    } catch (error) {
      console.error(
        'Error loading checkout setup:',
        error
      );
    } finally {
      setLoading(false);
    }
  }

  /*
   * CREATE CUSTOMER PROFILE IF NEEDED
   */
  async function handleCreateProfile() {
    if (!customerName.trim() || !phone.trim()) {
      Alert.alert(
        'Missing Fields',
        'Please enter your full name and phone number.'
      );

      return;
    }

    if (!authUserId) {
      return;
    }

    try {
      setCreatingProfile(true);

      const { data, error } = await supabase
        .from('customers')
        .insert({
          auth_user_id: authUserId,
          customer_name:
            customerName.trim(),
          phone: phone.trim(),
        })
        .select()
        .single();

      if (error || !data) {
        Alert.alert(
          'Error',
          error?.message ||
            'Could not create your customer profile.'
        );

        return;
      }

      setCustomerId(String(data.id));

      Alert.alert(
        'Success',
        'Profile linked successfully.'
      );
    } catch (error) {
      console.error(
        'Error creating customer profile:',
        error
      );

      Alert.alert(
        'Error',
        'Could not create your customer profile.'
      );
    } finally {
      setCreatingProfile(false);
    }
  }

  /*
   * ADDRESS FORM
   */
  const updateFormField = (
    key: keyof SavedAddress,
    value: string
  ) => {
    setFormAddress(previous => ({
      ...previous,
      [key]: value,
    }));
  };

  const validateForm = () => {
    if (
      !formAddress.address_line1.trim() ||
      !formAddress.city.trim() ||
      !formAddress.pin_code.trim()
    ) {
      Alert.alert(
        'Missing Fields',
        'Please complete address line 1, city and pincode.'
      );

      return false;
    }

    return true;
  };

  async function handleAddressResolution(
    saveToDatabase: boolean
  ) {
    if (!validateForm() || !customerId) {
      return;
    }

    if (saveToDatabase) {
      try {
        await supabase
          .from('customer_addresses')
          .update({
            is_default: false,
          })
          .eq('customer_id', customerId);

        const {
          data: newAddress,
          error,
        } = await supabase
          .from('customer_addresses')
          .insert({
            customer_id: customerId,
            is_default: true,
            address_line1:
              formAddress.address_line1,
            address_line2:
              formAddress.address_line2 || null,
            landmark:
              formAddress.landmark || null,
            city: formAddress.city,
            state: formAddress.state,
            pin_code:
              formAddress.pin_code,
            latitude:
              formAddress.latitude ?? null,
            longitude:
              formAddress.longitude ?? null,
          })
          .select()
          .single();

        if (error) {
          console.error(
            'Error saving address:',
            error
          );

          setAddress({
            ...formAddress,
          });
        } else if (newAddress) {
          setAddress({
            id: newAddress.id,
            address_line1:
              newAddress.address_line1 || '',
            address_line2:
              newAddress.address_line2 || '',
            landmark:
              newAddress.landmark || '',
            city: newAddress.city || '',
            state: newAddress.state || '',
            pin_code:
              newAddress.pin_code || '',
            latitude:
              newAddress.latitude !== null &&
              newAddress.latitude !==
                undefined
                ? Number(
                    newAddress.latitude
                  )
                : null,
            longitude:
              newAddress.longitude !== null &&
              newAddress.longitude !==
                undefined
                ? Number(
                    newAddress.longitude
                  )
                : null,
          });
        }
      } catch (error) {
        console.error(
          'Error saving address:',
          error
        );

        setAddress({
          ...formAddress,
        });
      }
    } else {
      setAddress({
        ...formAddress,
      });
    }

    setShowAddressForm(false);
  }

  function handlePlaceOrderPress() {
    if (isPlacingOrder || placeOrderLockRef.current) return;
    if (finalReminderRecommendations.length > 0) {
      setShowFinalReminder(true);
      return;
    }
    placeOrder();
  }

  function addFinalReminderProduct(product: any) {
    const added = addToCart(product);
    if (!added) {
      Alert.alert('Unable to add item', 'This product may have reached its stock limit.');
      return;
    }
    setCartItems(cart.map(item => ({ ...item })));
  }

  /*
   * PLACE MULTI-VENDOR ORDER
   */
  async function placeOrder() {
    if (isPlacingOrder || placeOrderLockRef.current) {
      return;
    }

    placeOrderLockRef.current = true;
    try {
      setIsPlacingOrder(true);
      const orderGroup = selectedVendorGroup;
      if (!orderGroup) throw new Error('Please select a store to place an order.');

      /*
       * AUTH
       */
      const { data: userData } =
        await supabase.auth.getUser();

      if (!userData.user?.id) {
        Alert.alert(
          'Session Error',
          'Your session could not be verified. Please login again.'
        );

        return;
      }

      /*
       * CUSTOMER
       */
      const {
        data: currentCustomer,
        error: currentCustomerError,
      } = await supabase
        .from('customers')
        .select('id')
        .eq(
          'auth_user_id',
          userData.user.id
        )
        .maybeSingle();

      if (
        currentCustomerError ||
        !currentCustomer
      ) {
        Alert.alert(
          'Profile Error',
          'Could not locate your customer profile.'
        );

        return;
      }

      /*
       * ADDRESS
       */
      if (!address) {
        Alert.alert(
          'Address Required',
          'Please select or enter a delivery address.'
        );

        return;
      }

      /*
       * CART
       */
      if (!cartItems.length) {
        Alert.alert(
          'Cart Empty',
          'Please add products before checkout.'
        );

        return;
      }

      const outOfRangeGroups = orderGroup.isOutOfRange ? [orderGroup] : [];
      const unknownDistanceGroups = orderGroup.distanceKm == null ? [orderGroup] : [];
      if (outOfRangeGroups.length > 0 || unknownDistanceGroups.length > 0) {
        const affectedStores = [orderGroup.storeName];
        Alert.alert(
          'Delivery unavailable',
          affectedStores.length
            ? `Delivery is currently unavailable for: ${affectedStores.join(', ')}. Please check the delivery address or try another store.`
            : 'Delivery is currently unavailable for this address.'
        );
        return;
      }

      /*
       * VARIANT STOCK PRE-FLIGHT
       * The current order_items schema has no confirmed variant_id field.
       * Recheck the selected variant stock before creating an order; the
       * variant label and price are retained in the existing order item fields.
       */
      const selectedVariantIds = Array.from(new Set(
        orderGroup.items.map(item => item.variant_id).filter((value): value is string => !!value)
      ));
      if (selectedVariantIds.length > 0) {
        const { data: currentVariants, error: variantStockError } = await supabase
          .from('product_variants')
          .select('id,name,stock,status')
          .in('id', selectedVariantIds);
        if (variantStockError) {
          throw new Error('Could not verify variant availability. Please try again.');
        }
        const variantById = new Map((currentVariants || []).map((variant: any) => [variant.id, variant]));
        const unavailable = orderGroup.items.find(item => {
          if (!item.variant_id) return false;
          const variant: any = variantById.get(item.variant_id);
          return !variant || variant.status !== 'active' || Number(variant.stock || 0) < Number(item.quantity || 0);
        });
        if (unavailable) {
          Alert.alert(
            'Variant unavailable',
            `${unavailable.name} is no longer available in the selected quantity. Please update your cart.`
          );
          return;
        }
      }

      /*
       * STANDARD PRODUCT STOCK PRE-FLIGHT
       * Variant lines are checked against product_variants above. Simple
       * products are checked against products.stock here. This is validation
       * only; stock is deducted by the vendor order-acceptance workflow so
       * checkout does not double-deduct inventory.
       */
      const standardProductIds = Array.from(new Set(
        orderGroup.items
          .filter(item => !item.variant_id && !item.allow_loose_quantity)
          .map(item => item.id)
      ));

      if (standardProductIds.length > 0) {
        const { data: currentProducts, error: productStockError } = await supabase
          .from('products')
          .select('id,name,stock,status')
          .in('id', standardProductIds);

        if (productStockError) {
          throw new Error('Could not verify product stock. Please try again.');
        }

        const productById = new Map(
          (currentProducts || []).map((product: any) => [String(product.id), product])
        );

        const unavailableProduct = orderGroup.items.find(item => {
          if (item.variant_id || item.allow_loose_quantity) return false;
          const current: any = productById.get(String(item.id));
          return !current ||
            current.status !== 'active' ||
            Number(current.stock || 0) < Number(item.quantity || 0);
        });

        if (unavailableProduct) {
          Alert.alert(
            'Product unavailable',
            `${unavailableProduct.name} is no longer available in the selected quantity. Please update your cart.`
          );
          return;
        }
      }

      /*
       * VALIDATE THAT EVERY ITEM HAS A VENDOR
       */
      const itemsWithoutVendor = orderGroup.items.filter(
        item => !item.vendor_id
      );

      if (itemsWithoutVendor.length > 0) {
        Alert.alert(
          'Checkout Error',
          'One or more cart items are missing vendor information. Please remove those items and add them again.'
        );

        return;
      }

      /*
       * ACTIVE ADDRESS MUST HAVE A DATABASE ID
       */
      let activeAddress: SavedAddress | null =
        address;

      if (!activeAddress.id) {
        const {
          data: freshAddress,
          error: freshAddressError,
        } = await supabase
          .from('customer_addresses')
          .select(
            'id, address_line1, address_line2, landmark, city, state, pin_code, latitude, longitude'
          )
          .eq(
            'customer_id',
            currentCustomer.id
          )
          .eq('is_default', true)
          .maybeSingle();

        if (
          !freshAddressError &&
          freshAddress
        ) {
          activeAddress = {
            id: freshAddress.id,
            address_line1:
              freshAddress.address_line1 ||
              '',
            address_line2:
              freshAddress.address_line2 ||
              '',
            landmark:
              freshAddress.landmark || '',
            city: freshAddress.city || '',
            state:
              freshAddress.state || '',
            pin_code:
              freshAddress.pin_code || '',
            latitude:
              freshAddress.latitude !== null &&
              freshAddress.latitude !==
                undefined
                ? Number(
                    freshAddress.latitude
                  )
                : null,
            longitude:
              freshAddress.longitude !== null &&
              freshAddress.longitude !==
                undefined
                ? Number(
                    freshAddress.longitude
                  )
                : null,
          };

          setAddress(activeAddress);
        }
      }

      if (!activeAddress?.id) {
        Alert.alert(
          'Address Error',
          'Unable to determine your delivery address. Please save your address again.'
        );

        return;
      }

      /*
       * MULTI-VENDOR ORDER CREATION
       *
       * Create only the selected vendor order. Other store items remain in
       * the local cart until the customer chooses the next store or cancels them.
       */
      const orderPayloads = [orderGroup]
        .filter(group => group.items.length > 0)
        .map(group => {
          if (!group.vendorId) {
            throw new Error('A cart group is missing its vendor.');
          }

          const orderNumber = 'ORD-' + Math.floor(100000 + Math.random() * 900000);
          const deliveryOtp = Math.floor(100000 + Math.random() * 900000).toString();
          const vendorDistance = group.distanceKm !== null && Number.isFinite(group.distanceKm)
            ? Number(group.distanceKm.toFixed(3))
            : null;

          const items = group.items.map(item => {
            const itemPrice = Number(item.price || 0);
            const measuredQuantity = Number(item.quantity || 0);
            const unit = String(item.quantity_unit || '').toLowerCase();
            const conversion = unit === 'gm' || unit === 'ml' ? 0.001 : 1;
            const itemQuantity = item.allow_loose_quantity ? 1 : measuredQuantity;
            const itemTotal = Number((
              itemPrice * (item.allow_loose_quantity ? measuredQuantity * conversion : measuredQuantity)
            ).toFixed(2));
            const gstRate = Number(item.gst_rate || 0);
            const taxableValue = gstRate > 0
              ? Number((itemTotal / (1 + gstRate / 100)).toFixed(2))
              : itemTotal;
            const gstAmount = Number((itemTotal - taxableValue).toFixed(2));
            const halfGst = Number((gstAmount / 2).toFixed(2));

            return {
              product_id: item.id,
              quantity: itemQuantity,
              loose_quantity: item.allow_loose_quantity ? measuredQuantity : null,
              quantity_unit: item.allow_loose_quantity ? item.quantity_unit : null,
              unit_price: itemPrice,
              total_price: itemTotal,
              product_name: item.name || 'Product',
              gst_rate: gstRate,
              taxable_value: taxableValue,
              gst_amount: gstAmount,
              cgst_amount: halfGst,
              sgst_amount: halfGst,
              igst_amount: 0,
              hsn_code: null,
            };
          });

          const subtotal = Number(items.reduce((sum, item) => sum + item.total_price, 0).toFixed(2));
          const deliveryFee = Number(Number(group.billing.deliveryFee || 0).toFixed(2));
          const configuredPlatformFee = Number(Number(group.billing.platformFee || 0).toFixed(2));
          const totalAmount = Number((subtotal + deliveryFee + configuredPlatformFee).toFixed(2));

          return {
            store_name: group.storeName,
            order: {
              order_number: orderNumber,
              customer_id: currentCustomer.id,
              customer_auth_id: userData.user.id,
              customer_address_id: activeAddress.id,
              vendor_id: group.vendorId,
              subtotal,
              delivery_fee: deliveryFee,
              platform_fee: configuredPlatformFee,
              total_amount: totalAmount,
              payment_method: 'COD',
              delivery_code: deliveryOtp,
              delivery_distance_km: vendorDistance,
              actual_distance_km: vendorDistance,
              chargeable_distance_km: Math.ceil(Number(group.billing.chargeableDistanceKm || 0)),
              rider_earning: Number(Number(group.billing.riderEarning || 0).toFixed(2)),
              rivo_delivery_margin: Number(Number(group.billing.rivoDeliveryMargin || 0).toFixed(2)),
              vendor_commission: Number(Number(group.billing.vendorCommission || 0).toFixed(2)),
              vendor_earning: Number(Number(group.billing.vendorEarning || 0).toFixed(2)),
            },
            items,
          };
        });

      if (orderPayloads.length === 0) {
        throw new Error('No valid vendor orders could be created.');
      }

      const { data: checkoutResult, error: checkoutError } = await supabase.rpc(
        'create_multi_vendor_orders',
        { p_orders: orderPayloads }
      );

      if (checkoutError) {
        throw new Error(checkoutError.message || 'The database could not complete checkout.');
      }

      const createdOrderSummaries: CreatedVendorOrderSummary[] =
        (checkoutResult?.orders || []).map((order: any) => ({
          orderId: String(order.order_id),
          orderNumber: String(order.order_number),
          storeName: String(order.store_name || 'Partner Store'),
          totalAmount: Number(order.total_amount || 0),
          savingsAmount: Number(
            orderGroup.items.reduce((sum, item) => {
              const mrp = Number(item.mrp || 0);
              const sellingPrice = Number(item.price || 0);
              const unit = String(item.quantity_unit || '').toLowerCase();
              const conversion = unit === 'gm' || unit === 'ml' ? 0.001 : 1;
              const quantity = item.allow_loose_quantity
                ? Number(item.quantity || 0) * conversion
                : Number(item.quantity || 0);
              return sum + Math.max(0, mrp - sellingPrice) * quantity;
            }, 0).toFixed(2)
          ),
          otp: String(order.otp || ''),
        }));

      /*
       * NOTHING CREATED
       */
      if (
        createdOrderSummaries.length ===
        0
      ) {
        throw new Error(
          'No valid vendor orders could be created.'
        );
      }

      /*
       * ONLY CLEAR CART AFTER ALL
       * ORDERS + ITEMS + PAYMENTS SUCCEED.
       */
      removeVendorFromCart(orderGroup.vendorId);

      setCreatedOrders(
        createdOrderSummaries
      );
    } catch (error: any) {
      console.error(
        'Error placing multi-vendor order:',
        error
      );

      Alert.alert(
        'Order Placement Error',
        error?.message ||
          'Could not complete checkout. Please try again.'
      );
    } finally {
      placeOrderLockRef.current = false;
      setIsPlacingOrder(false);
    }
  }

  /*
   * LOADING
   *
   * Missing coordinates DO NOT block checkout.
   */
  if (loading) {
    return (
      <View
        style={
          styles.loadingContainer
        }
      >
        <ActivityIndicator
          size="large"
          color="#22CC71"
        />

        <Text
          style={
            styles.loadingText
          }
        >
          Preparing checkout...
        </Text>
      </View>
    );
  }

  /*
   * EMPTY CART
   */
  if (!cartItems.length && !createdOrders) {
    return (
      <View
        style={
          styles.emptyCartContainer
        }
      >
        <Text
          style={
            styles.emptyCartTitle
          }
        >
          Your cart is empty
        </Text>

        <Text
          style={
            styles.emptyCartSubtitle
          }
        >
          Add some products before checkout.
        </Text>

        <Pressable
          style={
            styles.primaryButton
          }
          onPress={() =>
            router.replace('/')
          }
        >
          <Text
            style={
              styles.primaryButtonText
            }
          >
            Continue Shopping
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={
        styles.mainWrapper
      }
    >
      {/* HEADER */}
      <View
        style={
          styles.topNavBar
        }
      >
        <Pressable
          onPress={() =>
            router.back()
          }
          style={
            styles.backButtonIcon
          }
        >
          <Ionicons
            name="arrow-back"
            size={22}
            color="#0D0D0D"
          />
        </Pressable>

        <Text
          style={
            styles.navTitle
          }
        >
          Checkout
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={
          styles.container
        }
        showsVerticalScrollIndicator={
          false
        }
      >
        {/* PROFILE */}
        {!customerId && (
          <View
            style={[
              styles.card,
              styles.profileWarningCard,
            ]}
          >
            <Text
              style={
                styles.profileWarningTitle
              }
            >
              Complete Your Profile
            </Text>

            <Text
              style={
                styles.profileWarningText
              }
            >
              Add your name and phone number
              to continue with checkout.
            </Text>

            <TextInput
              placeholder="Your Full Name *"
              placeholderTextColor="#94A3B8"
              value={customerName}
              onChangeText={
                setCustomerName
              }
              style={
                styles.input
              }
            />

            <TextInput
              placeholder="Mobile Phone Number *"
              placeholderTextColor="#94A3B8"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={
                setPhone
              }
              style={
                styles.input
              }
            />

            <Pressable
              onPress={
                handleCreateProfile
              }
              disabled={
                creatingProfile
              }
              style={({ pressed }) => [
                styles.profileCreateButton,
                pressed &&
                  styles.microInteractionState,
              ]}
            >
              {creatingProfile ? (
                <ActivityIndicator
                  color="#FFFFFF"
                  size="small"
                />
              ) : (
                <Text
                  style={
                    styles.profileCreateButtonText
                  }
                >
                  Create & Continue
                </Text>
              )}
            </Pressable>
          </View>
        )}

        {/* DELIVERY INFORMATION */}
        <View
          style={
            styles.deliveryInfoCard
          }
        >
          <View
            style={
              styles.deliveryInfoDot
            }
          />

          <View
            style={
              styles.deliveryInfoContent
            }
          >
            <Text
              style={
                styles.deliveryInfoTitle
              }
            >
              Delivery timing
            </Text>

            <Text
              style={
                styles.deliveryInfoText
              }
            >
              Your delivery time depends on
              the store and distance.
            </Text>
          </View>
        </View>

        {/* ADDRESS */}
        <View
          style={
            styles.card
          }
        >
          <Text
            style={
              styles.sectionHeader
            }
          >
            Delivery Address
          </Text>

          {address &&
          !showAddressForm ? (
            <View
              style={
                styles.addressInfoBox
              }
            >
              <Text
                style={
                  styles.addressText
                }
              >
                {address.address_line1}
              </Text>

              {!!address.address_line2 && (
                <Text
                  style={
                    styles.addressText
                  }
                >
                  {
                    address.address_line2
                  }
                </Text>
              )}

              {!!address.landmark && (
                <Text
                  style={
                    styles.addressSubtext
                  }
                >
                  Landmark:{' '}
                  {
                    address.landmark
                  }
                </Text>
              )}

              <Text
                style={
                  styles.addressCityText
                }
              >
                {address.city},{' '}
                {address.state} -{' '}
                {address.pin_code}
              </Text>

              <Pressable
                style={
                  styles.changeAddressBtn
                }
                onPress={() =>
                  setShowAddressForm(
                    true
                  )
                }
              >
                <Text
                  style={
                    styles.changeAddressBtnText
                  }
                >
                  Edit Address
                </Text>
              </Pressable>
            </View>
          ) : !showAddressForm ? (
            <View
              style={
                styles.addressEmptyState
              }
            >
              <Text
                style={
                  styles.errorText
                }
              >
                No delivery address configured.
              </Text>

              <Pressable
                disabled={
                  !customerId
                }
                style={[
                  styles.primaryButton,
                  !customerId &&
                    styles.disabledButton,
                ]}
                onPress={() =>
                  setShowAddressForm(
                    true
                  )
                }
              >
                <Text
                  style={
                    styles.primaryButtonText
                  }
                >
                  Add Address
                </Text>
              </Pressable>
            </View>
          ) : null}

          {showAddressForm && (
            <View
              style={
                styles.addressFormFields
              }
            >
              <TextInput
                placeholder="Address Line 1 *"
                placeholderTextColor="#94A3B8"
                value={
                  formAddress.address_line1
                }
                onChangeText={value =>
                  updateFormField(
                    'address_line1',
                    value
                  )
                }
                style={
                  styles.input
                }
              />

              <TextInput
                placeholder="Address Line 2"
                placeholderTextColor="#94A3B8"
                value={
                  formAddress.address_line2
                }
                onChangeText={value =>
                  updateFormField(
                    'address_line2',
                    value
                  )
                }
                style={
                  styles.input
                }
              />

              <TextInput
                placeholder="Landmark"
                placeholderTextColor="#94A3B8"
                value={
                  formAddress.landmark
                }
                onChangeText={value =>
                  updateFormField(
                    'landmark',
                    value
                  )
                }
                style={
                  styles.input
                }
              />

              <View
                style={
                  styles.row
                }
              >
                <TextInput
                  placeholder="City *"
                  placeholderTextColor="#94A3B8"
                  value={
                    formAddress.city
                  }
                  onChangeText={value =>
                    updateFormField(
                      'city',
                      value
                    )
                  }
                  style={[
                    styles.input,
                    styles.halfInputLeft,
                  ]}
                />

                <TextInput
                  placeholder="State"
                  placeholderTextColor="#94A3B8"
                  value={
                    formAddress.state
                  }
                  onChangeText={value =>
                    updateFormField(
                      'state',
                      value
                    )
                  }
                  style={[
                    styles.input,
                    styles.halfInputRight,
                  ]}
                />
              </View>

              <TextInput
                placeholder="Pin Code *"
                placeholderTextColor="#94A3B8"
                keyboardType="number-pad"
                value={
                  formAddress.pin_code
                }
                onChangeText={value =>
                  updateFormField(
                    'pin_code',
                    value
                  )
                }
                style={
                  styles.input
                }
              />

              <Text
                style={
                  styles.promptLabel
                }
              >
                Save this address for future
                checkouts?
              </Text>

              <View
                style={
                  styles.row
                }
              >
                <Pressable
                  style={[
                    styles.actionChip,
                    styles.saveDefaultChip,
                  ]}
                  onPress={() =>
                    handleAddressResolution(
                      true
                    )
                  }
                >
                  <Text
                    style={
                      styles.actionChipText
                    }
                  >
                    Save Default
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    styles.actionChip,
                    styles.useOnceChip,
                  ]}
                  onPress={() =>
                    handleAddressResolution(
                      false
                    )
                  }
                >
                  <Text
                    style={
                      styles.actionChipText
                    }
                  >
                    Use Once
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>

        {/* MULTI-VENDOR ORDER */}
        <View
          style={
            styles.card
          }
        >
          <View
            style={
              styles.sectionHeaderRow
            }
          >
            <Text
              style={
                styles.sectionHeader
              }
            >
              Your Order
            </Text>

            <Text
              style={
                styles.itemCountText
              }
            >
              {cartItems.length}{' '}
              {cartItems.length === 1
                ? 'item'
                : 'items'}
            </Text>
          </View>

          {vendorOrderGroups.map(
            (group, groupIndex) => (
              <View
                key={
                  group.vendorId
                }
                style={[
                  styles.vendorGroupBlock,
                  groupIndex >
                    0 &&
                    styles.vendorGroupSeparator,
                ]}
              >
                <View
                  style={
                    styles.vendorHeaderRow
                  }
                >
                  <Text
                    style={
                      styles.vendorStoreTitle
                    }
                  >
                    {group.storeName}
                  </Text>
{vendorOrderGroups.length > 1 && (
                    <Pressable
                      onPress={() => setSelectedVendorId(group.vendorId)}
                      style={[
                        styles.storeSelectButton,
                        selectedVendorGroup?.vendorId === group.vendorId && styles.storeSelectButtonActive,
                      ]}
                    >
                      <Text style={[
                        styles.storeSelectButtonText,
                        selectedVendorGroup?.vendorId === group.vendorId && styles.storeSelectButtonTextActive,
                      ]}>
                        {selectedVendorGroup?.vendorId === group.vendorId ? 'Selected' : 'Choose'}
                      </Text>
                    </Pressable>
                  )}

                </View>

                {group.items.map(
                  (
                    item,
                    itemIndex
                  ) => (
                    <View
                      key={`${group.vendorId}-${item.id}-${itemIndex}`}
                      style={
                        styles.summaryItemRow
                      }
                    >
                      <View
                        style={
                          styles.summaryItemContent
                        }
                      >
                        <Text
                          style={
                            styles.itemName
                          }
                          numberOfLines={
                            2
                          }
                        >
                          {item.name}
                        </Text>

                        <Text
                          style={
                            styles.itemQuantity
                          }
                        >
                          Qty:{' '}
                          {
                            item.quantity
                          }{' '}
                          × ₹
                          {Number(
                            item.price ||
                              0
                          ).toFixed(
                            2
                          )}
                        </Text>
                      </View>

                      <Text
                        style={
                          styles.itemPrice
                        }
                      >
                        ₹
                        {(() => {
                          const unit = String(item.quantity_unit || '').toLowerCase();
                          const conversion = unit === 'gm' || unit === 'ml' ? 0.001 : 1;
                          const multiplier = item.allow_loose_quantity
                            ? Number(item.quantity || 0) * conversion
                            : Number(item.quantity || 0);
                          return (Number(item.price || 0) * multiplier).toFixed(2);
                        })()}
                      </Text>
                    </View>
                  )
                )}

                <View
                  style={
                    styles.vendorSubtotalRow
                  }
                >
                  <Text
                    style={
                      styles.vendorSubtotalLabel
                    }
                  >
                    Store Subtotal
                  </Text>

                  <Text
                    style={
                      styles.vendorSubtotalValue
                    }
                  >
                    ₹
                    {group.subtotal.toFixed(
                      2
                    )}
                  </Text>
                </View>
              </View>
            )
          )}
        </View>

        {/* BILL DETAILS */}
        <View
          style={
            styles.card
          }
        >
          <Text
            style={
              styles.sectionHeader
            }
          >
            Bill Details
          </Text>

          <View
            style={
              styles.breakdownRow
            }
          >
            <Text
              style={
                styles.breakdownLabel
              }
            >
              Items Total
            </Text>

            <Text
              style={
                styles.breakdownValue
              }
            >
              ₹
              {aggregateBilling.itemsTotal.toFixed(
                2
              )}
            </Text>
          </View>

          <View
            style={
              styles.breakdownRow
            }
          >
            <Text
              style={
                styles.breakdownLabel
              }
            >
              Delivery Fee
            </Text>

            <Text
              style={
                styles.breakdownValue
              }
            >
              ₹
              {aggregateBilling.deliveryFee.toFixed(
                2
              )}
            </Text>
          </View>

          <View
            style={
              styles.breakdownRow
            }
          >
            <Text
              style={
                styles.breakdownLabel
              }
            >
              Platform Fee
            </Text>

            <Text
              style={
                styles.breakdownValue
              }
            >
              ₹
              {aggregateBilling.platformFee.toFixed(
                2
              )}
            </Text>
          </View>

          {aggregateBilling.gstIncluded > 0 && (
            <View style={styles.breakdownRow}>
              <Text style={styles.breakdownLabel}>
                GST included in item prices
              </Text>
              <Text style={styles.breakdownValue}>
                ₹{aggregateBilling.gstIncluded.toFixed(2)}
              </Text>
            </View>
          )}

          <Text style={styles.gstNotice}>
            Product prices include applicable GST.
          </Text>

          <View
            style={
              styles.grandTotalRow
            }
          >
            <Text
              style={
                styles.grandTotalLabel
              }
            >
              Grand Total
            </Text>

            <Text
              style={
                styles.grandTotalValue
              }
            >
              ₹
              {aggregateBilling.grandTotal.toFixed(
                2
              )}
            </Text>
          </View>
        </View>

        {/* PAYMENT */}
        <View
          style={
            styles.card
          }
        >
          <Text
            style={
              styles.sectionHeader
            }
          >
            Payment Method
          </Text>

          <View
            style={
              styles.paymentOptionSelected
            }
          >
            <View
              style={
                styles.radioFilled
              }
            />

            <View
              style={
                styles.paymentTextWrapper
              }
            >
              <Text
                style={
                  styles.paymentMethodNameText
                }
              >
                Cash on Delivery
              </Text>

              <Text
                style={
                  styles.paymentMethodSubtitleText
                }
              >
                Pay cash or scan the rider&apos;s dynamic UPI QR when your order is delivered.
              </Text>
            </View>
          </View>

          <View
            style={
              styles.noticeCardContainer
            }
          >
            <Text
              style={
                styles.noticeCardBody
              }
            >
              All orders are placed as Cash on Delivery (COD).
              {'\n\n'}
              At delivery, you can pay the rider in cash or by scanning the dynamic RivoCity UPI QR code shown on the rider&apos;s app.
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* STICKY FOOTER */}
      <View
        style={
          styles.stickyFooterPanel
        }
      >
        <View
          style={
            styles.stickyFooterLeft
          }
        >
          <Text
            style={
              styles.orderTotalTitleLabel
            }
          >
            Selected store total
          </Text>

          <Text
            style={
              styles.stickyTotalAmountText
            }
          >
            ₹
            {(selectedVendorGroup?.billing.grandTotal ?? 0).toFixed(2)}
          </Text>
        </View>

        <Pressable
          onPress={
            handlePlaceOrderPress
          }
          disabled={
            !address ||
            isPlacingOrder ||
            !customerId ||
            !selectedVendorGroup ||
            selectedVendorGroup.isOutOfRange || selectedVendorGroup.distanceKm == null
          }
          style={({ pressed }) => [
            styles.stickyOrderPlacementButton,
            (!address ||
              isPlacingOrder ||
              !customerId ||
              !selectedVendorGroup ||
              selectedVendorGroup.isOutOfRange || selectedVendorGroup.distanceKm == null) &&
              styles.disabledButton,
            pressed &&
              address &&
              !isPlacingOrder &&
              customerId &&
              !!selectedVendorGroup &&
              !selectedVendorGroup.isOutOfRange && selectedVendorGroup.distanceKm != null &&
              styles.microInteractionState,
          ]}
        >
          {isPlacingOrder ? (
            <ActivityIndicator
              color="#FFFFFF"
              size="small"
            />
          ) : (
            <Text
              style={
                styles.stickyButtonText
              }
            >
              Place Order
            </Text>
          )}
        </Pressable>
      </View>

      {/* FINAL CHECKOUT REMINDER */}
      <Modal
        visible={showFinalReminder}
        transparent
        animationType="fade"
        onRequestClose={() => setShowFinalReminder(false)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.58)', justifyContent: 'center', padding: 20 }}>
          <View style={{ backgroundColor: '#FFFFFF', borderRadius: 22, padding: 18, maxHeight: '82%' }}>
            <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: '#DCFCE7', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
              <Ionicons name="basket-outline" size={23} color="#15803D" />
            </View>
            <Text style={{ color: '#0F172A', fontSize: 20, fontWeight: '900' }}>Forgot anything?</Text>
            <Text style={{ color: '#64748B', fontSize: 13, lineHeight: 19, marginTop: 5, marginBottom: 14 }}>
              Before you place your order from {selectedVendorGroup?.storeName || 'this store'}, take one last look at these useful items.
            </Text>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 8 }}>
              {finalReminderRecommendations.map((product: any) => (
                <View key={product.id} style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 14, padding: 9, gap: 10 }}>
                  {product.image_url ? (
                    <Image source={{ uri: product.image_url }} style={{ width: 58, height: 58, borderRadius: 10, backgroundColor: '#F8FAFC' }} resizeMode="contain" />
                  ) : (
                    <View style={{ width: 58, height: 58, borderRadius: 10, backgroundColor: '#F1F5F9', alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="cube-outline" size={22} color="#94A3B8" />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={2} style={{ color: '#0F172A', fontSize: 13, fontWeight: '800' }}>{product.name}</Text>
                    <Text style={{ color: '#16A34A', fontSize: 14, fontWeight: '900', marginTop: 3 }}>₹{Number(product.price || 0).toFixed(2)}</Text>
                  </View>
                  <Pressable onPress={() => addFinalReminderProduct(product)} style={{ backgroundColor: '#16A34A', paddingHorizontal: 13, paddingVertical: 9, borderRadius: 10 }}>
                    <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '900' }}>+ Add</Text>
                  </Pressable>
                </View>
              ))}
            </ScrollView>
            <Pressable
              onPress={() => { setShowFinalReminder(false); placeOrder(); }}
              style={{ backgroundColor: '#16A34A', borderRadius: 13, paddingVertical: 14, alignItems: 'center', marginTop: 10 }}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '900' }}>No thanks, place my order</Text>
            </Pressable>
            <Pressable onPress={() => setShowFinalReminder(false)} style={{ paddingVertical: 11, alignItems: 'center' }}>
              <Text style={{ color: '#64748B', fontSize: 13, fontWeight: '700' }}>Review checkout</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* SUCCESS MODAL */}
      <Modal
        visible={
          createdOrders !== null
        }
        animationType="none"
        transparent
      >
        <View
          style={
            styles.modalSystemOverlayBackground
          }
        >
          <Animated.View
            style={[
              styles.successScreenCardContainer,
              {
                opacity:
                  fadeAnim,
                transform: [
                  {
                    scale:
                      scaleAnim,
                  },
                ],
              },
            ]}
          >
            <ScrollView
              style={
                styles.successScroll
              }
              contentContainerStyle={
                styles.successScrollContent
              }
              showsVerticalScrollIndicator={
                false
              }
            >
              <Animated.View
                style={[
                  styles.successScreenBadgeCircle,
                  {
                    transform: [
                      {
                        scale:
                          checkmarkBounce.interpolate(
                            {
                              inputRange: [
                                0,
                                0.5,
                                0.8,
                                1,
                              ],
                              outputRange: [
                                0.3,
                                1.2,
                                0.95,
                                1,
                              ],
                            }
                          ),
                      },
                    ],
                  },
                ]}
              >
                <Ionicons
                  name="checkmark"
                  size={32}
                  color="#FFFFFF"
                />
              </Animated.View>

              <Text
                style={
                  styles.successTitle
                }
              >
                Order Placed Successfully
              </Text>

              <Text
                style={
                  styles.successSubtitle
                }
              >
                Thank you for ordering on
                RivoCity
              </Text>

              <Text
                style={
                  styles.successOrderCountText
                }
              >
                Your selected store order has been sent.
              </Text>

              {createdOrders?.map(
                (
                  order,
                  index
                ) => (
                  <View
                    key={
                      order.orderId
                    }
                    style={
                      styles.successMetaCard
                    }
                  >
                    <View
                      style={
                        styles.successVendorHeader
                      }
                    >
                      <Text
                        style={
                          styles.successVendorStoreHeader
                        }
                      >
                        {
                          order.storeName
                        }
                      </Text>

                      <Text
                        style={
                          styles.successVendorOrderNumberBadge
                        }
                      >
                        {
                          order.orderNumber
                        }
                      </Text>
                    </View>

                    <View
                      style={
                        styles.metaItemSeparator
                      }
                    />

                    <View
                      style={
                        styles.metaItemRow
                      }
                    >
                      <Text
                        style={
                          styles.metaCardLabel
                        }
                      >
                        Payment
                      </Text>

                      <Text
                        style={
                          styles.metaCardValue
                        }
                      >
                        Cash on Delivery
                      </Text>
                    </View>

                    <View
                      style={
                        styles.metaItemRow
                      }
                    >
                      <Text
                        style={
                          styles.metaCardLabel
                        }
                      >
                        Order Amount
                      </Text>

                      <Text
                        style={
                          styles.metaCardValueHighlight
                        }
                      >
                        ₹
                        {order.totalAmount.toFixed(
                          2
                        )}
                      </Text>
                    </View>

                    {order.savingsAmount > 0 && (
                      <View style={styles.savingsMessageCard}>
                        <Ionicons name="pricetag" size={17} color="#168A4A" />
                        <Text style={styles.savingsMessageText}>
                          You saved ₹{order.savingsAmount.toFixed(2)} on this order!
                        </Text>
                      </View>
                    )}

                    <View
                      style={
                        styles.metaItemSeparator
                      }
                    />

                    <Pressable
                      style={({ pressed }) => [
                        styles.trackOrderInlineButton,
                        pressed &&
                          styles.microInteractionState,
                      ]}
                      onPress={() => {
                        setCreatedOrders(
                          null
                        );

                        router.replace({
                          pathname:
                            '/orders/[id]',
                          params: {
                            id: order.orderId,
                          },
                        });
                      }}
                    >
                      <Text
                        style={
                          styles.trackOrderInlineButtonText
                        }
                      >
                        Track Order
                      </Text>
                    </Pressable>

                    {index <
                      (createdOrders?.length ??
                        0) -
                        1 && (
                      <View
                        style={
                          styles.successOrderDivider
                        }
                      />
                    )}
                  </View>
                )
              )}

              {cartItems.length > 0 ? (
                <>
                  <Text style={styles.remainingStoresText}>
                    {vendorOrderGroups.length} store{vendorOrderGroups.length === 1 ? '' : 's'} remaining in your cart.
                  </Text>
                  <Pressable
                    style={({ pressed }) => [
                      styles.trackOrderInlineButton,
                      pressed && styles.microInteractionState,
                    ]}
                    onPress={() => setCreatedOrders(null)}
                  >
                    <Text style={styles.trackOrderInlineButtonText}>Place next store order</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      styles.returnShoppingButton,
                      pressed && styles.microInteractionState,
                    ]}
                    onPress={() => {
                      clearCart();
                      setCreatedOrders(null);
                      router.replace('/');
                    }}
                  >
                    <Text style={styles.returnShoppingButtonText}>Cancel remaining store orders</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  style={({ pressed }) => [
                    styles.returnShoppingButton,
                    pressed && styles.microInteractionState,
                  ]}
                  onPress={() => {
                    setCreatedOrders(null);
                    router.replace('/');
                  }}
                >
                  <Text style={styles.returnShoppingButtonText}>Continue shopping</Text>
                </Pressable>
              )}
            </ScrollView>
          </Animated.View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  mainWrapper: {
    flex: 1,
    backgroundColor: '#FAFAFA',
  },

  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FAFAFA',
  },

  loadingText: {
    marginTop: 12,
    color: '#64748B',
    fontSize: 13,
    fontWeight: '500',
  },

  emptyCartContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: '#FAFAFA',
  },

  emptyCartTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0D0D0D',
  },

  emptyCartSubtitle: {
    fontSize: 14,
    color: '#64748B',
    marginTop: 6,
    marginBottom: 20,
    textAlign: 'center',
  },

  topNavBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 60,
    paddingBottom: 16,
    paddingHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },

  backButtonIcon: {
    padding: 8,
    marginRight: 8,
  },

  navTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0D0D0D',
  },

  container: {
    padding: 16,
    paddingBottom: 170,
  },

  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.02,
    shadowRadius: 8,
    elevation: 2,
  },

  sectionHeader: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0D0D0D',
    marginBottom: 14,
  },

  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  itemCountText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
    marginBottom: 14,
  },

  profileWarningCard: {
    borderColor: '#F97316',
    backgroundColor: '#FFF7ED',
  },

  profileWarningTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#F97316',
    marginBottom: 6,
  },

  profileWarningText: {
    fontSize: 13,
    color: '#64748B',
    marginBottom: 12,
    fontWeight: '500',
    lineHeight: 18,
  },

  profileCreateButton: {
    backgroundColor: '#F97316',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },

  profileCreateButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },

  deliveryInfoCard: {
    flexDirection: 'row',
    backgroundColor: '#E8FBF0',
    borderWidth: 1,
    borderColor: '#22CC71',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
    alignItems: 'center',
  },

  deliveryInfoDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#22CC71',
    marginRight: 12,
  },

  deliveryInfoContent: {
    flex: 1,
  },

  deliveryInfoTitle: {
    fontSize: 13,
    color: '#0D0D0D',
    fontWeight: '700',
  },

  deliveryInfoText: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    marginTop: 2,
    lineHeight: 17,
  },

  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: '#0D0D0D',
    marginBottom: 10,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  halfInputLeft: {
    flex: 1,
    marginRight: 8,
  },

  halfInputRight: {
    flex: 1,
  },

  addressInfoBox: {
    marginTop: 2,
  },

  addressText: {
    fontSize: 14,
    color: '#334155',
    fontWeight: '600',
    lineHeight: 20,
  },

  addressSubtext: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
    marginTop: 7,
  },

  addressCityText: {
    fontSize: 13,
    color: '#64748B',
    marginTop: 5,
    fontWeight: '500',
  },

  changeAddressBtn: {
    marginTop: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },

  changeAddressBtnText: {
    color: '#334155',
    fontSize: 13,
    fontWeight: '600',
  },

  addressEmptyState: {
    alignItems: 'center',
    paddingVertical: 10,
  },

  errorText: {
    fontSize: 13,
    color: '#64748B',
    marginBottom: 12,
    fontWeight: '500',
  },

  primaryButton: {
    backgroundColor: '#22CC71',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 10,
  },

  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },

  addressFormFields: {
    marginTop: 4,
  },

  promptLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 6,
    marginBottom: 8,
  },

  actionChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },

  saveDefaultChip: {
    backgroundColor: '#22CC71',
    marginRight: 8,
  },

  useOnceChip: {
    backgroundColor: '#64748B',
  },

  actionChipText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  vendorGroupBlock: {
    paddingVertical: 8,
  },

  vendorGroupSeparator: {
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 8,
    paddingTop: 14,
  },

  vendorHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },

  storeSelectButton: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#DCE5DF',
    backgroundColor: '#FFFFFF',
  },
  storeSelectButtonActive: {
    backgroundColor: '#EAF8EF',
    borderColor: '#168A4A',
  },
  storeSelectButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  storeSelectButtonTextActive: {
    color: '#168A4A',
  },
  remainingStoresText: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 12,
    textAlign: 'center',
  },

  vendorStoreTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#0D0D0D',
  },

  vendorDistanceText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#22CC71',
    marginLeft: 10,
  },

  summaryItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
  },

  summaryItemContent: {
    flex: 1,
    paddingRight: 12,
  },

  itemName: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },

  itemQuantity: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },

  itemPrice: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0D0D0D',
  },

  vendorSubtotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 9,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#F8FAFC',
  },

  vendorSubtotalLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
  },

  vendorSubtotalValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0D0D0D',
  },

  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },

  breakdownLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },

  breakdownValue: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '600',
  },

  gstNotice: {
    fontSize: 11,
    color: '#94A3B8',
    fontStyle: 'italic',
    marginTop: 6,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },

  grandTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
  },

  grandTotalLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0D0D0D',
  },

  grandTotalValue: {
    fontSize: 18,
    fontWeight: '900',
    color: '#22CC71',
  },

  paymentOptionSelected: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8FBF0',
    borderWidth: 1.5,
    borderColor: '#22CC71',
    borderRadius: 14,
    padding: 16,
  },

  radioFilled: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 5,
    borderColor: '#22CC71',
    marginRight: 12,
    backgroundColor: '#FFFFFF',
  },

  paymentTextWrapper: {
    flex: 1,
  },

  paymentMethodNameText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0D0D0D',
  },

  paymentMethodSubtitleText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
    fontWeight: '500',
  },

  noticeCardContainer: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginTop: 12,
  },

  noticeCardBody: {
    fontSize: 12,
    color: '#64748B',
    lineHeight: 18,
    fontWeight: '500',
  },

  stickyFooterPanel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 14,
    paddingBottom: 36,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: -6,
    },
    shadowOpacity: 0.04,
    shadowRadius: 12,
    elevation: 6,
  },

  stickyFooterLeft: {
    flex: 1,
    justifyContent: 'center',
  },

  orderTotalTitleLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '600',
    marginBottom: 2,
  },

  stickyTotalAmountText: {
    fontSize: 21,
    fontWeight: '900',
    color: '#0D0D0D',
  },

  stickyOrderPlacementButton: {
    backgroundColor: '#22CC71',
    paddingHorizontal: 22,
    paddingVertical: 15,
    borderRadius: 14,
    minWidth: 150,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#22CC71',
    shadowOffset: {
      width: 0,
      height: 4,
    },
    shadowOpacity: 0.15,
    shadowRadius: 8,
    elevation: 3,
  },

  stickyButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.2,
  },

  disabledButton: {
    backgroundColor: '#CBD5E1',
    shadowOpacity: 0,
    elevation: 0,
  },

  microInteractionState: {
    opacity: 0.9,
    transform: [
      {
        scale: 0.98,
      },
    ],
  },

  modalSystemOverlayBackground: {
    flex: 1,
    backgroundColor:
      'rgba(15, 23, 42, 0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 40,
  },

  successScreenCardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    width: '100%',
    maxWidth: 380,
    maxHeight: '90%',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 8,
    },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 8,
  },

  successScroll: {
    width: '100%',
  },

  successScrollContent: {
    alignItems: 'center',
    paddingBottom: 6,
  },

  successScreenBadgeCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#22CC71',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    marginTop: 6,
  },

  successTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0D0D0D',
    textAlign: 'center',
  },

  successSubtitle: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
    fontWeight: '600',
  },

  successOrderCountText: {
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
    marginTop: 6,
  },

  successMetaCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    width: '100%',
    padding: 14,
    marginTop: 14,
  },

  successVendorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  successVendorStoreHeader: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#0D0D0D',
    paddingRight: 8,
  },

  successVendorOrderNumberBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#22CC71',
    backgroundColor: '#E8FBF0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },

  metaItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },

  metaCardLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '500',
  },

  metaCardValue: {
    fontSize: 13,
    color: '#334155',
    fontWeight: '600',
    textAlign: 'right',
  },

  metaCardValueHighlight: {
    fontSize: 14,
    color: '#22CC71',
    fontWeight: '800',
  },

  savingsMessageCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EAF8EF',
    borderWidth: 1,
    borderColor: '#B7E4C7',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    marginTop: 10,
  },

  savingsMessageText: {
    color: '#168A4A',
    fontSize: 13,
    fontWeight: '800',
    marginLeft: 7,
    textAlign: 'center',
  },

  metaItemSeparator: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 8,
  },

  trackOrderInlineButton: {
    backgroundColor: '#22CC71',
    width: '100%',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    marginTop: 10,
  },

  trackOrderInlineButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  successOrderDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginTop: 14,
  },

  returnShoppingButton: {
    backgroundColor: '#FFFFFF',
    width: '100%',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginTop: 14,
  },

  returnShoppingButtonText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
});